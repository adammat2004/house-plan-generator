import { describeEntity } from "@/domain/commands/describe";
import { GARAGE_WALLS, GARDEN_ROOM_WALLS, GARDEN_WALL_HEIGHT, GATE_HEIGHT, GROUND_LAYER, GROUND_LIMITS, POOL_SURROUND, SHELTER_HEIGHT } from "@/domain/exterior/catalog";
import { rearSideOf } from "@/domain/exterior/facing";
import { facingOn, groundOver, groundRect, groundsOf, placeGround, plotRound, sideOfGround } from "@/domain/exterior/grounds";
import { analyzeEnvelope, type EnvelopeSide } from "@/domain/geometry/envelope";
import { roundToPrecision } from "@/domain/geometry/numeric";
import { OPPOSITE_SIDE, SIDE_NORMAL } from "@/domain/geometry/outline";
import { overlapArea, rectToPolygon } from "@/domain/geometry/polygons";
import type { Rect } from "@/domain/geometry/vector";
import type { Ground, GroundKind, Level, NewGround, Point2 } from "@/domain/plan/types";
import type { Site } from "@/domain/project/site";
import { SNAP, STEP } from "./elementPlacement";
import type { Grip, Handled, Travel } from "./extensionDrag";

/** What dragging something in the garden, or one of its handles, does to its place and size, in plan metres. */

type Placed = Pick<Ground, "position" | "facing" | "width" | "depth">;

/** How far from the house one can go where there's no plot to keep it in, m. */
const FAR = 25;
/** Room the handles of something flat on the ground stand up in, m. */
const LOW = 0.06;

/** How tall one stands, near enough for its handles and the block that shows where a new one would go. */
export function groundHeight(g: Pick<Ground, "kind" | "width"> & { style?: string }): number {
  switch (g.kind) {
    case "garage":
      return GARAGE_WALLS;
    case "garden_room":
      return GARDEN_ROOM_WALLS;
    case "carport":
    case "pergola":
      return SHELTER_HEIGHT;
    case "garden_wall":
      return GARDEN_WALL_HEIGHT[(g.style ?? "brick") as keyof typeof GARDEN_WALL_HEIGHT];
    case "gates":
      return GATE_HEIGHT;
    case "hot_tub":
    case "outdoor_kitchen":
      return 0.9;
    case "tree":
      return g.width;
    default:
      return LOW;
  }
}

/** One as the handles see it. */
export function handledGround(level: Level, g: Ground): Handled {
  return { kind: "ground", id: g.id, noun: describeEntity(level, g.id).toLowerCase(), facing: g.facing, rect: groundRect(g), width: g.width, depth: g.depth, height: groundHeight(g) };
}

/** Lines along each axis an edge settles on: the house's faces, the street, and the edges of what else is in the garden. */
function edgeLines(level: Level, g: Pick<Ground, "kind"> & { id?: string }, site: Site | undefined): { x: number[]; y: number[] } {
  const lines = { x: [] as number[], y: [] as number[] };
  const env = analyzeEnvelope(level);
  if (env.ok) for (const e of env.info.edges) (e.facing === "north" || e.facing === "south" ? lines.y : lines.x).push(e.facing === "north" || e.facing === "south" ? e.outside.start.y : e.outside.start.x);
  for (const o of groundsOf(level)) {
    if (o.id === g.id) continue;
    const r = groundRect(o);
    lines.x.push(r.minX, r.maxX);
    lines.y.push(r.minY, r.maxY);
  }
  const round = plotRound({ ...level, grounds: undefined }, site);
  if (round && (g.kind === "driveway" || GROUND_LAYER[g.kind] === "edge")) {
    lines.x.push(round.plot.minX, round.plot.maxX);
    lines.y.push(round.plot.minY, round.plot.maxY);
  }
  return lines;
}

/** The line within reach of a value, if any. */
const lineNear = (v: number, lines: readonly number[]): number | null => {
  const near = lines.filter((l) => Math.abs(l - v) <= SNAP).sort((a, b) => Math.abs(a - v) - Math.abs(b - v))[0];
  return near ?? null;
};
const step = (v: number) => Math.round(v / STEP) * STEP;

/** Where the middles of garage doors are, across the way they face: a driveway lines up with them. */
function doorMiddles(level: Level, facing: EnvelopeSide): number[] {
  const upright = facing === "north" || facing === "south";
  const own = groundsOf(level).filter((g) => g.kind === "garage" && (g.facing === "north" || g.facing === "south") === upright).map((g) => (upright ? g.position.x : g.position.y));
  const env = analyzeEnvelope(level);
  if (!env.ok) return own;
  const built = Object.values(level.openings).flatMap((o) => {
    const e = o.kind === "door" && o.garage ? env.info.edges.find((x) => x.wallId === o.wallId) : undefined;
    if (!e || (e.facing === "north" || e.facing === "south") !== upright) return [];
    const { start, end, length } = e.axis;
    const t = (o.offset + o.width / 2) / length;
    return [upright ? start.x + (end.x - start.x) * t : start.y + (end.y - start.y) * t];
  });
  return [...own, ...built];
}

/** The rectangle it may lie in: the plot, or a fair way round the house where there isn't one. */
function reach(level: Level, site: Site | undefined): Rect | null {
  const env = analyzeEnvelope(level);
  if (!env.ok) return null;
  const round = plotRound(level, site);
  if (round?.given) return round.plot;
  const h = env.info.outsideRect;
  return { minX: h.minX - FAR, maxX: h.maxX + FAR, minY: h.minY - FAR, maxY: h.maxY + FAR };
}

/** One moved so its middle is at a point: its edges settling on the house's and its neighbours', and kept on the plot. */
export function groundMoved(level: Level, g: Pick<Ground, "kind" | "facing" | "width" | "depth"> & { id?: string }, to: Point2, site?: Site): Placed {
  const r = groundRect({ ...g, position: to });
  const lines = edgeLines(level, g, site);
  const middles = g.kind === "driveway" ? doorMiddles(level, g.facing) : [];
  const upright = g.facing === "north" || g.facing === "south";
  const bounds = reach(level, site);
  const settle = (axis: "x" | "y") => {
    const [lo, hi] = axis === "x" ? [r.minX, r.maxX] : [r.minY, r.maxY];
    const half = (hi - lo) / 2;
    const middle = (axis === "x") === upright ? lineNear(to[axis], middles) : null;
    const [a, b] = [lineNear(lo, lines[axis]), lineNear(hi, lines[axis])];
    let at: number;
    if (middle !== null) at = middle;
    else if (a !== null && (b === null || Math.abs(a - lo) <= Math.abs(b - hi))) at = a + half;
    else if (b !== null) at = b - half;
    else at = step(lo) + half;
    if (bounds) {
      const [min, max] = axis === "x" ? [bounds.minX, bounds.maxX] : [bounds.minY, bounds.maxY];
      if (max - min >= 2 * half) at = Math.min(Math.max(at, min + half), max - half);
    }
    return roundToPrecision(at);
  };
  return { position: { x: settle("x"), y: settle("y") }, facing: g.facing, width: g.width, depth: g.depth };
}

/** The place and size a handle dragged this far asks for: the edges it doesn't hold stay where they are. */
export function groundResized(level: Level, g: Ground, grip: Grip, travel: Travel, site?: Site): Placed {
  const { width, depth } = GROUND_LIMITS[g.kind];
  const out = SIDE_NORMAL[g.facing];
  const along = { x: -out.y || 0, y: out.x || 0 };
  const lines = edgeLines(level, g, site);
  const r = groundRect(g);
  const next = { ...r };
  /** Moves the edge facing a direction out by a distance, settling on a line near it, within the least and most across. */
  const pull = (dir: Point2, by: number, { min, max }: { min: number; max: number }) => {
    const axis = dir.x !== 0 ? "x" : "y";
    const sign = dir.x + dir.y;
    const [near, far] = axis === "x" ? (sign > 0 ? (["maxX", "minX"] as const) : (["minX", "maxX"] as const)) : sign > 0 ? (["maxY", "minY"] as const) : (["minY", "maxY"] as const);
    const wanted = r[near] + sign * by;
    const at = lineNear(wanted, lines[axis]) ?? r[far] + sign * step(Math.abs(wanted - r[far]) * (Math.sign(wanted - r[far]) === sign ? 1 : 0));
    const size = Math.min(Math.max((at - r[far]) * sign, min), max);
    next[near] = r[far] + sign * size;
  };
  const back = (v: Point2) => ({ x: -v.x || 0, y: -v.y || 0 });
  if (grip === "right" || grip === "bottomRight" || grip === "topRight") pull(along, travel.along, width);
  if (grip === "left" || grip === "bottomLeft" || grip === "topLeft") pull(back(along), -travel.along, width);
  if (grip === "front" || grip === "bottomLeft" || grip === "bottomRight") pull(out, travel.out, depth);
  if (grip === "back") pull(back(out), -travel.out, depth);
  return groundOver(next, g.facing);
}

/** One let go over the house, brought straight out from it on the side it's nearest until it's clear. */
function clearOfHouse(level: Level, g: Placed & Pick<Ground, "kind">, side: EnvelopeSide): Placed {
  const env = analyzeEnvelope(level);
  if (!env.ok) return g;
  const house = { outer: env.info.outsideRing, holes: [] };
  const hits = (p: Placed) => overlapArea(rectToPolygon(groundRect(p)), house) > 1e-3;
  if (!hits(g)) return g;
  const out = SIDE_NORMAL[side];
  const gap = GROUND_LAYER[g.kind] === "building" ? 0.5 : g.kind === "pool" ? POOL_SURROUND : 0;
  const at = (by: number): Placed => ({ ...g, position: { x: roundToPrecision(g.position.x + out.x * by), y: roundToPrecision(g.position.y + out.y * by) } });
  // Out past each wall that faces that way in turn, the nearest first.
  const r = groundRect(g);
  const inner = out.x > 0 ? r.minX : out.x < 0 ? -r.maxX : out.y > 0 ? r.minY : -r.maxY;
  const faces = env.info.edges.filter((e) => e.facing === side).map((e) => (out.x ? e.outside.start.x * out.x : e.outside.start.y * out.y) - inner);
  for (const by of faces.filter((d) => d > 0).sort((a, b) => a - b)) if (!hits(at(by))) return at(by + gap);
  return g;
}

/** A new one of the usual size with its middle under the pointer, or just clear of the house where that's over it. A patio turns to run along the side of the house it's on. */
export function newGroundAt(level: Level, kind: GroundKind, to: Point2, site?: Site): NewGround | null {
  const usual = placeGround(level, kind, site ? { site } : {});
  const { width, depth } = typeof usual === "string" ? { width: GROUND_LIMITS[kind].width.default, depth: GROUND_LIMITS[kind].depth.default } : usual;
  const env = analyzeEnvelope(level);
  if (!env.ok) return null;
  const side = sideOfGround(level, { position: to });
  // What looks to the street looks to it wherever the house is turned.
  const street = plotRound(level, site)?.street;
  const facing = facingOn(kind, side, street ? OPPOSITE_SIDE[street] : rearSideOf(level));
  const { position } = clearOfHouse(level, { kind, ...groundMoved(level, { kind, facing, width, depth }, to, site) }, side);
  const placed = { position, facing, width, depth };
  // As the usual one is made, but here.
  return { ...(typeof usual === "string" ? { kind, ...(kind === "garage" ? { roof: "gabled" } : kind === "garden_room" || kind === "carport" ? { roof: "flat" } : {}) } : usual), ...placed } as NewGround;
}
