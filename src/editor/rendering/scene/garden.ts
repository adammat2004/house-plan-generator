import { deriveLevelGeometry, openingPlacement } from "@/domain/geometry/derive";
import { analyzeEnvelope, type EnvelopeEdge, type EnvelopeSide } from "@/domain/geometry/envelope";
import { OPPOSITE_SIDE } from "@/domain/geometry/outline";
import { difference, distanceToRing, intersection, pointInPolygon, polygonArea, rectToPolygon, union, type MultiPolygon, type PolygonWithHoles } from "@/domain/geometry/polygons";
import type { Rect } from "@/domain/geometry/vector";
import { GROUND_LAYER } from "@/domain/exterior/catalog";
import { groundRect, groundsOf, groundSurface, plotRound, rectOverlap, wholeRect } from "@/domain/exterior/grounds";
import { boundsOnPlan, houseSideFacing, shapeOnPlan, toPlan, type PlotLay } from "@/domain/exterior/plotLay";
import type { DetachedGarage, GardenThing, Ground, GroundSurface, Id, Level, Point2 } from "@/domain/plan/types";
import type { Site } from "@/domain/project/site";
import { poolOutline } from "./poolShape";
import { garageDoorWidth } from "../three/groundsModel";
import { inTheWay, paved, toStreet, wayToStreet, type InTheWay } from "./wayToStreet";

export { GARDEN_MARGIN } from "@/domain/project/site";

/**
 * The garden round a house, worked out from the house alone: a lawn to the
 * edge of the plot, a gravel strip at the foot of the walls, a terrace by
 * the garden doors, a path from the front door to the street, hedges on the
 * boundary and trees on the lawn. World metres, y up, like the plan; pure
 * data, so the plan, the 3D view and the layout pictures draw the same one.
 * All but the patios, garages, pools and the rest people put there themselves is
 * decoration, no part of the plan or its checks, and makes way for them.
 */

/** A patio or driveway of the plan's, or the paving round a pool, where it shows from under the house. */
export interface Paving {
  id: Id;
  kind: "patio" | "driveway";
  surface: GroundSurface;
  shape: MultiPolygon;
}

export interface GardenTree {
  x: number;
  y: number;
  /** Canopy radius, m. */
  r: number;
  /** Which of the theme's canopy greens. */
  shade: number;
}

export interface Garden {
  /** The plot the garden fills, on the plan: its bounds, where the house is turned on it. */
  plot: Rect;
  /** How it lies, with the plot in its own directions. */
  lay: PlotLay;
  /** Whether the plot is the site's own (a real boundary) rather than one made up round the house. */
  fromSite: boolean;
  /** Which side the back of the house is on. The street is opposite, unless the house is turned on its plot. */
  rear: EnvelopeSide;
  /** Which side of the house the terrace is on. */
  terraceSide: EnvelopeSide;
  lawn: MultiPolygon;
  /** The lawn reaching the plot's edge, where there's no hedge (a made-up garden). */
  lawnToEdge: MultiPolygon;
  /** Gravel at the foot of the walls. */
  apron: MultiPolygon;
  terrace: MultiPolygon;
  /** Drives drawn to garage doors that have no driveway of the plan's own, before anything's cut out of them. Part of the path. */
  drives: Array<Rect & { facing: EnvelopeSide }>;
  path: MultiPolygon;
  hedges: MultiPolygon;
  trees: GardenTree[];
  /** The plan's own patios and driveways, drawn over the rest. */
  paving: Paving[];
  /** Detached garages, by their footprints. */
  garages: DetachedGarage[];
  /** Everything else people put in it: pools, pergolas, planting and so on. */
  things?: GardenThing[];
}

const APRON = 0.6;
const TERRACE_DEPTH = 3;
const TERRACE_MIN = 4;
const PATH_WIDTH = 1.2;
const HEDGE = 0.7;
/** Trees keep this far from the walls, so dimension lines and the GARDEN and STREET labels stay clear. */
const TREE_CLEAR = 2.4;

const OUT: Record<EnvelopeSide, Point2> = { north: { x: 0, y: 1 }, south: { x: 0, y: -1 }, east: { x: 1, y: 0 }, west: { x: -1, y: 0 } };

const horizontal = (side: EnvelopeSide) => side === "north" || side === "south";

/**
 * A strip beside a stretch of outside face: from `near` to `far` metres out
 * from it, between `from` and `to` along it (coordinates on the face's axis).
 */
function strip(face: number, side: EnvelopeSide, from: number, to: number, near: number, far: number): PolygonWithHoles {
  const out = OUT[side];
  const a = face + (horizontal(side) ? out.y : out.x) * near;
  const b = face + (horizontal(side) ? out.y : out.x) * far;
  const [lo, hi] = [Math.min(from, to), Math.max(from, to)];
  return rectToPolygon(
    horizontal(side) ? { minX: lo, maxX: hi, minY: Math.min(a, b), maxY: Math.max(a, b) } : { minX: Math.min(a, b), maxX: Math.max(a, b), minY: lo, maxY: hi },
  );
}

/** Where an edge's outside face is (y for north and south faces, x for east and west), and its span along the face. */
function faceOf(edge: EnvelopeEdge): { face: number; lo: number; hi: number } {
  const { start, end } = edge.outside;
  return horizontal(edge.facing)
    ? { face: start.y, lo: Math.min(start.x, end.x), hi: Math.max(start.x, end.x) }
    : { face: start.x, lo: Math.min(start.y, end.y), hi: Math.max(start.y, end.y) };
}

const grown = (r: Rect, by: number): Rect => ({ minX: r.minX - by, maxX: r.maxX + by, minY: r.minY - by, maxY: r.maxY + by });

const ringRect = (ring: readonly Point2[]): Rect => ({ minX: Math.min(...ring.map((p) => p.x)), maxX: Math.max(...ring.map((p) => p.x)), minY: Math.min(...ring.map((p) => p.y)), maxY: Math.max(...ring.map((p) => p.y)) });

/** Coordinate along a face. */
const along = (side: EnvelopeSide, p: Point2) => (horizontal(side) ? p.x : p.y);

/** The plot's boundary on a side (y or x). */
function boundary(plot: Rect, side: EnvelopeSide): number {
  return side === "north" ? plot.maxY : side === "south" ? plot.minY : side === "east" ? plot.maxX : plot.minX;
}

/** A small fixed pseudo-random sequence, seeded from the house so its trees stay put. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Door {
  edge: EnvelopeEdge;
  lo: number;
  hi: number;
  centre: number;
  garage: boolean;
}

/** The doors in the outside walls, each on the face it opens through. */
function outsideDoors(level: Level, edges: EnvelopeEdge[]): Door[] {
  const geometry = deriveLevelGeometry(level);
  const doors: Door[] = [];
  for (const opening of Object.values(level.openings)) {
    if (opening.kind !== "door") continue;
    const edge = edges.find((e) => e.wallId === opening.wallId);
    const at = edge && openingPlacement(geometry, opening);
    if (!edge || !at) continue;
    const [a, b] = [along(edge.facing, at.start), along(edge.facing, at.end)];
    doors.push({ edge, lo: Math.min(a, b), hi: Math.max(a, b), centre: along(edge.facing, at.centre), garage: !!opening.garage });
  }
  return doors;
}

/** What's let into the ground, so nothing's laid under it. */
const SUNK: ReadonlySet<string> = new Set(["pool", "court", "flower_bed"]);
const sunkShape = (g: Ground): PolygonWithHoles => (g.kind === "pool" ? { outer: poolOutline(g), holes: [] } : rectToPolygon(groundRect(g)));

/** How wide a drive is where it goes round the house, and how much of one is left in front of a garage to turn in, m. */
const LANE = 3;
const TURNING = 5.5;

/** A drive from a face toward `facing`, `depth` long at most: as far as the plot goes, then on to the street if that's elsewhere. */
function driveTo(lay: PlotLay, round: InTheWay, back: Rect, facing: EnvelopeSide, depth: number): { straight: Rect; shapes: PolygonWithHoles[] } {
  const out = OUT[facing];
  const mid = horizontal(facing) ? { x: (back.minX + back.maxX) / 2, y: out.y > 0 ? back.minY : back.maxY } : { x: out.x > 0 ? back.minX : back.maxX, y: (back.minY + back.maxY) / 2 };
  const width = horizontal(facing) ? back.maxX - back.minX : back.maxY - back.minY;
  const plot = shapeOnPlan(lay, lay.plot);
  // How far the plot goes that way.
  let room = 0;
  while (room < 200 && pointInPolygon(plot, { x: mid.x + out.x * (room + 0.1), y: mid.y + out.y * (room + 0.1) })) room += 0.1;
  const long = Math.max(0.5, Math.min(depth, room - HEDGE));
  const to = (d: number): Rect => (horizontal(facing) ? { minX: back.minX, maxX: back.maxX, minY: Math.min(mid.y, mid.y + out.y * d), maxY: Math.max(mid.y, mid.y + out.y * d) } : { minX: Math.min(mid.x, mid.x + out.x * d), maxX: Math.max(mid.x, mid.x + out.x * d), minY: back.minY, maxY: back.maxY });
  const toward = streetwardOf(lay, facing);
  // Facing the street: on to it at its own width.
  if (toward > 0.99) {
    const all = to(toStreet(lay, mid));
    return { straight: all, shapes: [rectToPolygon(all)] };
  }
  const wide = Math.min(width, LANE);
  const from = Math.max(wide / 2, long - wide / 2);
  const start = { x: mid.x + out.x * from, y: mid.y + out.y * from };
  return { straight: to(long), shapes: [rectToPolygon(to(long)), ...paved(wayToStreet(lay, round, start, out, wide, wide / 2 + 0.9), wide)] };
}

const streetwardOf = (lay: PlotLay, facing: EnvelopeSide) => {
  const [a, b] = [toPlan(lay, { x: 0, y: 0 }), toPlan(lay, OUT[OPPOSITE_SIDE[lay.rear]])];
  return (b.x - a.x) * OUT[facing].x + (b.y - a.y) * OUT[facing].y;
};

/** Garages and garden rooms, which a way goes round. */
const buildingRects = (level: Level) => groundsOf(level).filter((g) => GROUND_LAYER[g.kind] === "building").map(groundRect);

/** Whether the street or the plot's edges have been moved, so a driveway may no longer end at the street. */
const moved = (site: Site | undefined) => !!site?.place;

/** The plan's patios and driveways, less what the house and any garage stand on. Patios lie over driveways. Driveways go on to the street where it has been moved. */
export function pavingOf(level: Level, site?: Site): Paving[] {
  const all = groundsOf(level);
  if (!all.length) return [];
  const env = analyzeEnvelope(level);
  const built: PolygonWithHoles[] = [...(env.ok ? [{ outer: env.info.outsideRing, holes: [] }] : []), ...all.filter((g) => GROUND_LAYER[g.kind] === "building" || SUNK.has(g.kind)).map(sunkShape)];
  const round = env.ok && moved(site) ? plotRound(level, site) : null;
  const shapeOf = (g: (typeof all)[number]): MultiPolygon => {
    const own = rectToPolygon(groundRect(g));
    if (g.kind !== "driveway" || !round || !env.ok) return difference(own, built);
    const { shapes } = driveTo(round.lay, inTheWay({ outer: env.info.outsideRing, holes: [] }, env.info.outsideRect, buildingRects(level)), groundRect(g), g.facing, g.depth);
    const plot = shapeOnPlan(round.lay, round.lay.plot);
    return union(shapes).flatMap((p) => intersection(p, plot)).flatMap((p) => difference(p, built));
  };
  const out: Paving[] = [];
  for (const g of all) if (g.kind === "pool" && g.surround !== "none") out.push({ id: g.id, kind: "patio", surface: g.surround ?? "paving", shape: difference(rectToPolygon(wholeRect(g)), built) });
  for (const kind of ["driveway", "patio"] as const)
    for (const g of all) if (g.kind === kind) out.push({ id: g.id, kind, surface: groundSurface(g)!, shape: shapeOf(g) });
  return out;
}

/** What's in the garden besides paving and garages. */
export const thingsOf = (level: Level): GardenThing[] => groundsOf(level).filter((g): g is GardenThing => g.kind !== "patio" && g.kind !== "driveway" && g.kind !== "garage");

const cache = new WeakMap<Level, Map<string, Garden | null>>();

/**
 * The garden round a floor's outline (the ground floor's, in practice), to
 * the edge of the site's plot when it has one; null while the outline isn't
 * closed.
 */
export function buildGarden(level: Level, site?: Site): Garden | null {
  const key = site?.plot || site?.place ? JSON.stringify([site.plot, site.setbacks, site.place]) : "";
  let byPlot = cache.get(level);
  if (!byPlot) cache.set(level, (byPlot = new Map()));
  if (!byPlot.has(key)) byPlot.set(key, makeGarden(level, site));
  return byPlot.get(key)!;
}

function makeGarden(level: Level, site: Site | undefined): Garden | null {
  const env = analyzeEnvelope(level);
  if (!env.ok) return null;
  const { outsideRect: house, outsideRing, edges, sideOfWall } = env.info;
  const rear: EnvelopeSide = (level.rearWallId && sideOfWall[level.rearWallId]) || "north";
  const front = OPPOSITE_SIDE[rear];
  // The site's plot, though never less than the house and the gravel round it.
  const round = plotRound(level, site)!;
  const given = round.given;
  const least = HEDGE + APRON + 0.3;
  const { house: stands, plot: owned } = round.lay;
  const lay: PlotLay = given
    ? { ...round.lay, plot: { minX: Math.min(owned.minX, stands.minX - least), minY: Math.min(owned.minY, stands.minY - least), maxX: Math.max(owned.maxX, stands.maxX + least), maxY: Math.max(owned.maxY, stands.maxY + least) } }
    : round.lay;
  /** Whether the street is square in front, as it is until the house is turned. */
  const square = !lay.turn;
  const plot = boundsOnPlan(lay, lay.plot);
  const plotPoly = shapeOnPlan(lay, lay.plot);
  const housePoly: PolygonWithHoles = { outer: outsideRing, holes: [] };
  const solid = inTheWay(housePoly, house, buildingRects(level));
  const everyDoor = outsideDoors(level, edges);
  const doors = everyDoor.filter((d) => !d.garage);
  const garageDoors = everyDoor.filter((d) => d.garage);
  // What's been put in the garden: everything made up round it keeps clear.
  const placed = groundsOf(level);
  const all = placed.map((g) => rectToPolygon(wholeRect(g)));
  // Of that, what covers the ground: grass and paving run on under a pergola or a tree.
  const items = placed.filter((g) => GROUND_LAYER[g.kind] === "paving" || GROUND_LAYER[g.kind] === "building" || SUNK.has(g.kind)).map((g) => (g.kind === "pool" && g.surround === "none" ? sunkShape(g) : rectToPolygon(wholeRect(g))));
  const bare = (part: "patio" | "driveway") => !!level.bareGarden?.includes(part);

  // Gravel along every face, its ends reaching round the corners.
  const skirt = edges.map((e) => {
    const f = faceOf(e);
    return strip(f.face, e.facing, f.lo - APRON, f.hi + APRON, 0, APRON);
  });
  const apron = difference(union([housePoly, ...skirt])[0] ?? housePoly, [housePoly, ...items]);

  /** How far the plot goes on past a stretch of a face. */
  const roomPast = (face: number, side: EnvelopeSide, lo: number, hi: number) => {
    if (square) return Math.abs(boundary(plot, side) - face);
    let far = 0;
    const at = (u: number, d: number) => (horizontal(side) ? { x: u, y: face + OUT[side].y * d } : { x: face + OUT[side].x * d, y: u });
    while (far < 60 && pointInPolygon(plotPoly, at(lo, far + 0.25)) && pointInPolygon(plotPoly, at(hi, far + 0.25))) far += 0.25;
    return far;
  };

  // A terrace on the garden side, across the garden doors if there are any, until there's a patio of the plan's own.
  // Where the garden is to one side, that's by the doors onto it if there are any, else still at the back of the house.
  const gardenward = houseSideFacing(lay, lay.garden);
  const terraceSide = gardenward !== front && doors.some((d) => d.edge.facing === gardenward) ? gardenward : rear;
  const rearEdges = edges.filter((e) => e.facing === terraceSide);
  const gardenDoors = doors.filter((d) => d.edge.facing === terraceSide);
  const main = gardenDoors.length
    ? gardenDoors.reduce((a, b) => (b.hi - b.lo > a.hi - a.lo ? b : a)).edge
    : rearEdges.find((e) => e.wallId === level.rearWallId) ?? rearEdges.reduce<EnvelopeEdge | undefined>((a, b) => (!a || b.outside.length > a.outside.length ? b : a), undefined);
  let terrace: MultiPolygon = [];
  if (main && !bare("patio") && !placed.some((g) => g.kind === "patio")) {
    const f = faceOf(main);
    const onFace = gardenDoors.filter((d) => d.edge === main);
    let [lo, hi] = onFace.length ? [Math.min(...onFace.map((d) => d.lo)) - 1.2, Math.max(...onFace.map((d) => d.hi)) + 1.2] : [(f.lo + f.hi) / 2 - (f.hi - f.lo) * 0.3, (f.lo + f.hi) / 2 + (f.hi - f.lo) * 0.3];
    if (hi - lo < TERRACE_MIN) [lo, hi] = [(lo + hi) / 2 - TERRACE_MIN / 2, (lo + hi) / 2 + TERRACE_MIN / 2];
    [lo, hi] = [Math.max(lo, f.lo), Math.min(hi, f.hi)];
    const room = roomPast(f.face, terraceSide, lo, hi) - HEDGE - 1;
    if (hi - lo > 1 && room > 1) terrace = difference(strip(f.face, terraceSide, lo, hi, 0, Math.min(TERRACE_DEPTH, room)), [housePoly, ...items]);
  }

  // A path from the front door to the street, round the corner from a door in a side wall.
  const middle = horizontal(front) ? (house.minX + house.maxX) / 2 : (house.minY + house.maxY) / 2;
  const frontDoor =
    doors.filter((d) => d.edge.facing === front).sort((a, b) => Math.abs(a.centre - middle) - Math.abs(b.centre - middle))[0] ??
    doors.find((d) => d.edge.facing !== rear);
  const street = boundary(plot, front);
  let path: MultiPolygon = [];
  let gate: PolygonWithHoles | null = null;
  const gates: PolygonWithHoles[] = [];
  if (frontDoor) {
    const f = faceOf(frontDoor.edge);
    const side = frontDoor.edge.facing;
    const [lo, hi] = [frontDoor.centre - PATH_WIDTH / 2, frontDoor.centre + PATH_WIDTH / 2];
    if (!square) {
      // Out from the door, then on to the street wherever it is.
      const at = (d: number) => (horizontal(side) ? { x: frontDoor.centre, y: f.face + OUT[side].y * d } : { x: f.face + OUT[side].x * d, y: frontDoor.centre });
      const start = at(Math.max(0.6, Math.min(1 + PATH_WIDTH / 2, roomPast(f.face, side, lo, hi) - HEDGE - PATH_WIDTH / 2)));
      const way = [at(0), ...wayToStreet(lay, solid, start, OUT[side], PATH_WIDTH, PATH_WIDTH / 2 + 1)];
      path = union(paved(way, PATH_WIDTH)).flatMap((p) => intersection(p, plotPoly)).flatMap((p) => difference(p, [housePoly]));
      gates.push(...paved(way, PATH_WIDTH + 0.4));
    } else if (side === front) {
      path = difference(strip(f.face, side, lo, hi, 0, Math.abs(street - f.face)), [housePoly]);
      gate = strip(street, front, lo - 0.2, hi + 0.2, -(HEDGE + 0.1), 0.1);
    } else {
      // Out from the side door, then along the side of the house to the street.
      const out = 1 + PATH_WIDTH;
      const leg = strip(f.face, side, lo, hi, 0, out);
      const run = strip(f.face, side, frontDoor.centre, street, 1, out);
      path = difference(union([leg, run])[0] ?? leg, [housePoly]);
      const sign = horizontal(side) ? OUT[side].y : OUT[side].x;
      gate = strip(street, front, f.face + sign - 0.2 * sign, f.face + sign * out + 0.2 * sign, -(HEDGE + 0.1), 0.1);
    }
  }

  // A drive from each garage door on the street side, as wide as the door, unless it has a driveway of the plan's own.
  if (gate) gates.push(gate);
  const outward = horizontal(front) ? OUT[front].y : OUT[front].x;
  const doorways = [
    ...garageDoors.filter((d) => d.edge.facing === front).map((d) => ({ face: faceOf(d.edge).face, lo: d.lo, hi: d.hi })),
    ...placed.filter((g) => g.kind === "garage" && g.facing === front).map((g) => {
      const half = garageDoorWidth(g.width) / 2;
      const mid = along(front, g.position);
      return { face: (horizontal(front) ? g.position.y : g.position.x) + (outward * g.depth) / 2, lo: mid - half, hi: mid + half };
    }),
  ];
  const own = placed.filter((g) => g.kind === "driveway").map(groundRect);
  const drives: Garden["drives"] = [];
  if (!square && !bare("driveway")) {
    // Turned, a garage's drive starts from its door and goes round to the street.
    const near = houseSideFacing(lay, "front");
    const all = [
      ...garageDoors.filter((d) => d.edge.facing === front || d.edge.facing === near).map((d) => ({ facing: d.edge.facing, face: faceOf(d.edge).face, lo: d.lo, hi: d.hi })),
      ...placed.filter((g) => g.kind === "garage").map((g) => {
        const [mid, out, half] = [along(g.facing, g.position), horizontal(g.facing) ? OUT[g.facing].y : OUT[g.facing].x, garageDoorWidth(g.width) / 2];
        return { facing: g.facing, face: (horizontal(g.facing) ? g.position.y : g.position.x) + (out * g.depth) / 2, lo: mid - half, hi: mid + half };
      }),
    ];
    for (const d of all) {
      const back = ringRect(strip(d.face, d.facing, d.lo - 0.2, d.hi + 0.2, 0, 1).outer);
      if (own.some((r) => rectOverlap(r, back) > 1)) continue;
      const { straight, shapes } = driveTo(lay, solid, back, d.facing, TURNING);
      drives.push({ ...straight, facing: d.facing });
      path = union([...path, ...union(shapes).flatMap((p) => intersection(p, plotPoly)).flatMap((p) => difference(p, [housePoly]))]);
      gates.push(...shapes);
    }
  }
  for (const d of bare("driveway") || !square ? [] : doorways) {
    const out = (street - d.face) * outward;
    if (out < 0.3) continue;
    const drive = strip(d.face, front, d.lo - 0.2, d.hi + 0.2, 0, out);
    const over = ringRect(drive.outer);
    if (own.some((r) => rectOverlap(r, over) > 1)) continue;
    const clear = difference(drive, [housePoly]);
    // A garage behind the house has no way through to the street.
    if (clear.reduce((sum, p) => sum + polygonArea(p), 0) < polygonArea(drive) - 0.5) continue;
    drives.push({ ...over, facing: front });
    path = union([...path, ...clear]);
    gates.push(strip(street, front, d.lo - 0.4, d.hi + 0.4, -(HEDGE + 0.1), 0.1));
  }
  path = path.flatMap((p) => difference(p, items));

  // Hedges round the plot, with a gap where the path and any drive go through.
  const inner: Rect = { minX: lay.plot.minX + HEDGE, minY: lay.plot.minY + HEDGE, maxX: lay.plot.maxX - HEDGE, maxY: lay.plot.maxY - HEDGE };
  const innerPoly = shapeOnPlan(lay, inner);
  const paving = pavingOf(level, site);
  // Driveways of the plan's own that go on to a street that was moved: more than their own ground.
  const laid = moved(site) ? paving.filter((p) => p.kind === "driveway").flatMap((p) => p.shape) : [];
  // Gates and walls on the boundary go right through the hedge; a tree beside it doesn't.
  const hedges = difference(plotPoly, [innerPoly, ...gates, ...laid, ...placed.filter((g) => g.kind !== "tree").map((g) => rectToPolygon(grown(groundRect(g), GROUND_LAYER[g.kind] === "edge" ? HEDGE : 0.2)))]);
  const lawn = difference(innerPoly, [housePoly, ...apron, ...terrace, ...path, ...laid, ...items]);

  const lawnToEdge = given ? lawn : difference(plotPoly, [housePoly, ...apron, ...terrace, ...path, ...laid, ...items]);
  return { plot, lay, fromSite: given, rear, terraceSide, lawn, lawnToEdge, apron, terrace, drives, path, hedges, trees: plantTrees(lay, inner, house, lawn, [...terrace, ...path, ...laid, ...all], outsideRing), paving, garages: placed.filter((g) => g.kind === "garage"), ...(thingsOf(level).length ? { things: thingsOf(level) } : {}) };
}

/**
 * Trees along the boundary, on the lawn: clear of the house (and its
 * dimension lines), the terrace and the path, and not crowding each other.
 */
function plantTrees(lay: PlotLay, inner: Rect, house: Rect, lawn: MultiPolygon, paved: MultiPolygon, outsideRing: PolygonWithHoles["outer"]): GardenTree[] {
  const rand = random(Math.round((house.maxX - house.minX) * 100) * 7919 + Math.round((house.maxY - house.minY) * 100));
  const trees: GardenTree[] = [];
  const onLawn = (p: Point2) => lawn.some((poly) => pointInPolygon(poly, p));
  const fits = (t: GardenTree) =>
    onLawn(t) &&
    !pointInPolygon({ outer: outsideRing, holes: [] }, t) &&
    distanceToRing(outsideRing, t) >= t.r + TREE_CLEAR &&
    paved.every((poly) => !pointInPolygon(poly, t) && distanceToRing(poly.outer, t) >= t.r * 0.7) &&
    trees.every((o) => Math.hypot(o.x - t.x, o.y - t.y) >= (o.r + t.r) * 0.85);
  const line = (a: Point2, b: Point2, step: number) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const count = Math.max(1, Math.round(length / step));
    for (let i = 0; i < count; i++) {
      const r = 0.7 + rand() * 0.6;
      const t = (i + 0.3 + rand() * 0.4) / count;
      // In from the hedge by the canopy, give or take.
      const inX = a.x === b.x ? (a.x === inner.minX ? 1 : -1) : 0;
      const inY = a.y === b.y ? (a.y === inner.minY ? 1 : -1) : 0;
      const depth = r + 0.15 + rand() * 0.5;
      const tree = { ...toPlan(lay, { x: a.x + (b.x - a.x) * t + inX * depth, y: a.y + (b.y - a.y) * t + inY * depth }), r, shade: Math.floor(rand() * 4) };
      if (fits(tree)) trees.push(tree);
    }
  };
  line({ x: inner.minX, y: inner.maxY }, { x: inner.maxX, y: inner.maxY }, 3.4);
  line({ x: inner.minX, y: inner.minY }, { x: inner.maxX, y: inner.minY }, 3.4);
  line({ x: inner.minX, y: inner.minY }, { x: inner.minX, y: inner.maxY }, 3.8);
  line({ x: inner.maxX, y: inner.minY }, { x: inner.maxX, y: inner.maxY }, 3.8);
  return trees;
}
