import { roomRegion } from "@/domain/design/analysis";
import { FURNITURE_CATALOG, takesRoom } from "@/domain/furniture/catalog";
import { backDirection, furnitureRect, rectOverlapArea } from "@/domain/furniture/geometry";
import { furnitureInRoom as allInRoom, roomContext, type RoomEdge } from "@/domain/furniture/layout";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { levelStairs } from "@/domain/geometry/stairs";
import { pointInPolygon, type MultiPolygon } from "@/domain/geometry/polygons";
import type { Furniture, FurnitureKind, Id, Level, PlanDocument, Point2 } from "@/domain/plan/types";

/**
 * Where a camera stands to show a room the way an interior photo would: in
 * the room, at a little under eye height, looking at its "feature wall" (the
 * bed head, the sofa, the kitchen units), with a wide but natural lens. Pure
 * plan geometry; the 3D renderers turn it into a three.js camera.
 */

export interface Point3 {
  x: number;
  y: number;
  /** Height above the floor, m. */
  z: number;
}

export interface CameraPose {
  eye: Point3;
  target: Point3;
  /** Vertical field of view, degrees. */
  vfov: number;
}

/** What stands in a room: nothing else is in the way of a camera, or worth turning it for. */
const furnitureInRoom = (level: Level, roomId: Id) => allInRoom(level, roomId).filter((f) => takesRoom(f.kind));

const EYE_HEIGHT = 1.45;
const TARGET_HEIGHT = 1.1;
const CLEARANCE = 0.3;

/** How much a piece standing against a wall makes it the wall to look at. */
const FEATURE: Partial<Record<FurnitureKind, number>> = {
  bed_king: 6,
  bed_double: 6,
  bed_single: 5,
  sofa_3: 5,
  sofa_2: 5,
  kitchen_run: 5,
  dining_set_6: 2,
  dining_set_4: 2,
  desk: 3,
  bath: 4,
  shower: 2,
  basin: 2,
  tv_unit: 1,
  wardrobe: 1,
  car: 2,
  dining_set_10: 3,
  fireplace: 4,
  grand_piano: 4,
  freestanding_bath: 4,
  double_basin: 2,
  hot_tub: 4,
  sauna: 3,
  treadmill: 3,
  exercise_bike: 2,
  weight_bench: 2,
  dumbbell_rack: 2,
  cinema_screen: 14,
  pool_table: 5,
  table_tennis: 4,
  bar_counter: 4,
  wine_rack: 4,
};

const inside = (clear: MultiPolygon, p: Point2) => clear.some((poly) => pointInPolygon(poly, p));

/** Inside the floor with some room around it, and not inside a piece of furniture. */
function standable(clear: MultiPolygon, blocked: ReturnType<typeof furnitureRect>[], p: Point2): boolean {
  for (const [dx, dy] of [
    [0, 0],
    [CLEARANCE, 0],
    [-CLEARANCE, 0],
    [0, CLEARANCE],
    [0, -CLEARANCE],
  ]) {
    if (!inside(clear, { x: p.x + dx, y: p.y + dy })) return false;
  }
  const spot = { minX: p.x - 0.15, minY: p.y - 0.15, maxX: p.x + 0.15, maxY: p.y + 0.15 };
  return !blocked.some((r) => rectOverlapArea(spot, r) > 0);
}

const edgeLength = (e: RoomEdge) => e.to - e.from;
const edgeMid = (e: RoomEdge): Point2 => (e.horizontal ? { x: (e.from + e.to) / 2, y: e.line } : { x: e.line, y: (e.from + e.to) / 2 });

function score(level: Level, roomId: Id, edge: RoomEdge, windows: Array<{ minX: number; minY: number; maxX: number; maxY: number }>): number {
  let total = edgeLength(edge) * 0.3;
  for (const item of furnitureInRoom(level, roomId)) {
    const weight = FEATURE[item.kind];
    if (!weight) continue;
    const back = backDirection(item.rotation);
    if (back.x !== edge.normal.x || back.y !== edge.normal.y) continue;
    const r = furnitureRect(item);
    const backFace = edge.horizontal ? (edge.normal.y > 0 ? r.maxY : r.minY) : edge.normal.x > 0 ? r.maxX : r.minX;
    const along = edge.horizontal ? [r.minX, r.maxX] : [r.minY, r.maxY];
    if (Math.abs(backFace - edge.line) > 0.2 || along[1] < edge.from || along[0] > edge.to) continue;
    total += weight * Math.min(1, FURNITURE_CATALOG[item.kind].width / 1.5);
  }
  const strip = edge.horizontal
    ? { minX: edge.from, maxX: edge.to, minY: edge.line - 0.05, maxY: edge.line + 0.05 }
    : { minX: edge.line - 0.05, maxX: edge.line + 0.05, minY: edge.from, maxY: edge.to };
  if (windows.some((w) => rectOverlapArea(strip, w) > 0)) total += 0.8;
  return total;
}

/** The clear strips inside a room's own windows; the context lists the whole floor's, on both sides. */
const windowsOf = (ctx: NonNullable<ReturnType<typeof roomContext>>) =>
  ctx.windows.map((w) => w.rect).filter((r) => {
    const [x, y] = [(r.minX + r.maxX) / 2, (r.minY + r.maxY) / 2];
    return inside(ctx.clear, { x, y });
  });

/** Rooms narrower than this, with no bed or sofa to look at, are seen along their length or across a corner. */
const SMALL = 2.7;
/** Across the picture in those, degrees. */
const SMALL_LENS = 88;
const SEATED: ReadonlySet<FurnitureKind> = new Set(["bed_king", "bed_double", "bed_single", "sofa_3", "sofa_2", "corner_sofa"]);

/** How much of the picture a piece's front fills, in radians of a {@link SMALL_LENS} view; none from behind or edge on. */
function frontInView(item: Furniture, eye: Point2, angle: number): number {
  const back = backDirection(item.rotation);
  const front = { x: item.position.x - (back.x * item.depth) / 2, y: item.position.y - (back.y * item.depth) / 2 };
  if ((front.x - eye.x) * back.x + (front.y - eye.y) * back.y < 0.2) return 0;
  const half = (SMALL_LENS * Math.PI) / 360;
  const [a, b] = [-1, 1].map((side) => {
    const to = Math.atan2(front.y + (side * back.x * item.width) / 2 - eye.y, front.x - (side * back.y * item.width) / 2 - eye.x) - angle;
    return Math.atan2(Math.sin(to), Math.cos(to));
  });
  if (Math.abs(a - b) > Math.PI) return 0;
  return Math.max(0, Math.min(half, Math.max(a, b)) - Math.max(-half, Math.min(a, b)));
}

type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

/** Stairs as seen on one floor: what they take up, where one steps on, and the way they go from there. */
export interface Flight {
  bodies: Bounds[];
  step: Point2;
  way: Point2;
  /** Climbing from this floor, so they hide what's behind them; else a well with a rail round it. */
  up: boolean;
}

/** The stairs a floor's rooms are seen with. */
export function flightsOf(doc: PlanDocument, levelId: Id): Flight[] {
  return levelStairs(doc, levelId).map(({ plan, role }) => {
    const up = role !== "end";
    const zone = up ? plan.departure : plan.arrival;
    const [a, b] = up ? plan.path : plan.path.slice(-2).reverse();
    const run = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { bodies: plan.footprint, step: { x: (zone.minX + zone.maxX) / 2, y: (zone.minY + zone.maxY) / 2 }, way: { x: (b.x - a.x) / run, y: (b.y - a.y) / run }, up };
  });
}

/** How well a view shows a flight of stairs: along them, from the end one steps on at, and near enough to a well to see down it. */
function stairsInView(flights: readonly Flight[], eye: Point2, dir: Point2): number {
  let most = 0;
  for (const { step, way, up } of flights) {
    const [dx, dy] = [step.x - eye.x, step.y - eye.y];
    const [behind, beside] = [dx * way.x + dy * way.y, Math.abs(dx * way.y - dy * way.x)];
    const along = dir.x * way.x + dir.y * way.y;
    if (behind > -0.5 && behind < (up ? 3 : 0.6) && beside < 1.5 && along > 0.7) most = Math.max(most, along);
  }
  return most;
}

/**
 * Where to stand in a hall, bathroom, utility or cupboard: square on to a wall
 * there's nothing to see but the wall, so look the way that shows the most
 * floor and the most fittings, past nothing tall. The room's own doors are shown shut.
 */
function smallRoomPose(level: Level, roomId: Id, ctx: NonNullable<ReturnType<typeof roomContext>>, aspect: number, flights: readonly Flight[]): CameraPose | null {
  const items = furnitureInRoom(level, roomId);
  const rects = items.map((item) => ({ item, r: furnitureRect(item), tall: item.height > 1.3 }));
  const within = (r: { minX: number; minY: number; maxX: number; maxY: number }, p: Point2, by = 0) => p.x > r.minX - by && p.x < r.maxX + by && p.y > r.minY - by && p.y < r.maxY + by;
  const shelved = rects.length > 0 && rects.every((r) => r.tall);
  const wells = flights.flatMap((f) => f.bodies);
  const climbs = flights.filter((f) => f.up).flatMap((f) => f.bodies);
  const longest = level.rooms[roomId]?.type === "hall" ? 7 : shelved ? 1 : 3;
  const { bounds: b } = ctx;
  const windows = windowsOf(ctx);
  let best: { eye: Point2; dir: Point2; far: number } | null = null;
  let top = -Infinity;
  const step = Math.max(0.2, Math.min(0.4, Math.max(b.maxX - b.minX, b.maxY - b.minY) / 24));
  for (let x = b.minX + 0.3; x <= b.maxX - 0.299; x += step) {
    for (let y = b.minY + 0.3; y <= b.maxY - 0.299; y += step) {
      const eye = { x, y };
      if (!standable(ctx.clear, [...rects.map((r) => r.r), ...wells], eye)) continue;
      const reaches: number[] = [];
      /** How far one sees from here, in the `k`th of sixteen ways round. */
      const reachOf = (k: number) => {
        const way = { x: Math.cos(((k % 16) * Math.PI) / 8), y: Math.sin(((k % 16) * Math.PI) / 8) };
        if (reaches[k % 16] !== undefined) return reaches[k % 16];
        let far = 0;
        while (far < 9) {
          const p = { x: x + way.x * (far + 0.1), y: y + way.y * (far + 0.1) };
          if (!inside(ctx.clear, p) || rects.some((r) => r.tall && within(r.r, p)) || climbs.some((r) => within(r, p))) break;
          far += 0.1;
        }
        return (reaches[k % 16] = far);
      };
      for (let k = 0; k < 16; k++) {
        const angle = (k * Math.PI) / 8;
        const dir = { x: Math.cos(angle), y: Math.sin(angle) };
        const far = reachOf(k);
        // A wall right beside the camera fills that half of the picture, however far it sees ahead.
        const beside = (Math.min(reachOf(k + 1), 1.5) + Math.min(reachOf(k + 15), 1.5)) / 2;
        let total = Math.min(far, longest) * 0.6 + beside * 0.9 + 4 * stairsInView(flights, eye, dir);
        for (const { item, r, tall } of rects) {
          const to = { x: (r.minX + r.maxX) / 2 - x, y: (r.minY + r.maxY) / 2 - y };
          const d = Math.hypot(to.x, to.y);
          const facing = (to.x * dir.x + to.y * dir.y) / (d || 1);
          if (facing < 0.72) continue;
          if (shelved) total += 3 * frontInView(item, eye, angle);
          if (tall && d < (shelved ? 1.2 : 0.9)) total -= shelved ? 4 : 1.5;
          else if (d > 0.7) total += (d > 1.1 ? 1 : 0.5) + 0.1 * (FEATURE[item.kind] ?? 1);
        }
        // Daylight ahead makes the picture.
        if (windows.some((w) => {
          const to = { x: (w.minX + w.maxX) / 2 - x, y: (w.minY + w.maxY) / 2 - y };
          const d = Math.hypot(to.x, to.y) || 1;
          return d > 1 && d < far + 1.2 && (to.x * dir.x + to.y * dir.y) / d > 0.85;
        })) total += 1.2;
        if (total > top + 1e-9) [top, best] = [total, { eye, dir, far }];
      }
    }
  }
  if (!best) return null;
  const reach = Math.max(1, Math.min(best.far, 3.5));
  // Down into a stairwell, so the steps show and not only the wall beyond them.
  const down = stairsInView(flights.filter((f) => !f.up), best.eye, best.dir) > 0;
  const hfov = down ? SMALL_LENS : best.far > 5 ? 72 : SMALL_LENS;
  return {
    eye: { ...best.eye, z: EYE_HEIGHT },
    target: { x: best.eye.x + best.dir.x * reach, y: best.eye.y + best.dir.y * reach, z: down ? 0.3 : best.far > 4 ? TARGET_HEIGHT + 0.15 : 0.95 },
    vfov: (2 * Math.atan(Math.tan((hfov * Math.PI) / 360) / aspect) * 180) / Math.PI,
  };
}

const corners = (r: { minX: number; minY: number; maxX: number; maxY: number }): Point2[] => [
  { x: r.minX, y: r.minY },
  { x: r.maxX, y: r.minY },
  { x: r.minX, y: r.maxY },
  { x: r.maxX, y: r.maxY },
];

/** Across the picture in a room with a bed or sofa, degrees. */
const ROOM_LENS = 74;

/**
 * Where to stand in a room with a bed or sofa: near a wall, looking the way
 * that takes in the most of the furniture whole and from its front, with a
 * window in the picture where there is one.
 */
function furnishedPose(level: Level, roomId: Id, ctx: NonNullable<ReturnType<typeof roomContext>>, aspect: number, flights: readonly Flight[]): CameraPose | null {
  const items = furnitureInRoom(level, roomId).map((item) => ({ item, r: furnitureRect(item), back: backDirection(item.rotation), weight: FEATURE[item.kind] ?? 1 }));
  const rects = [...items.map((i) => i.r), ...flights.flatMap((f) => f.bodies)];
  const { bounds: b } = ctx;
  const windows = windowsOf(ctx);
  const hanging = allInRoom(level, roomId).filter((f) => f.kind === "pendant_light");
  const half = (ROOM_LENS * Math.PI) / 360;
  const step = 0.3;
  let best: { eye: Point2; dir: Point2 } | null = null;
  let top = -Infinity;
  for (let x = b.minX + 0.32; x <= b.maxX - 0.319; x += step) {
    for (let y = b.minY + 0.32; y <= b.maxY - 0.319; y += step) {
      const eye = { x, y };
      // From out in the middle there's too little of the room ahead.
      if (Math.min(x - b.minX, b.maxX - x, y - b.minY, b.maxY - y) > 0.75 || !standable(ctx.clear, rects, eye)) continue;
      for (let k = 0; k < 24; k++) {
        const angle = (k * Math.PI) / 12;
        const dir = { x: Math.cos(angle), y: Math.sin(angle) };
        const aside = (p: Point2) => {
          const [dx, dy] = [p.x - x, p.y - y];
          return Math.abs(Math.atan2(dx * dir.y - dy * dir.x, dx * dir.x + dy * dir.y));
        };
        let far = 0;
        while (far < 7 && inside(ctx.clear, { x: x + dir.x * (far + 0.2), y: y + dir.y * (far + 0.2) })) far += 0.2;
        let total = far * 0.45 + 2 * stairsInView(flights, eye, dir);
        for (const { item, r, back, weight } of items) {
          const middle = { x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 };
          // A wardrobe beside the camera hides half the room, wherever its middle is.
          const near = { x: Math.max(r.minX, Math.min(r.maxX, x)), y: Math.max(r.minY, Math.min(r.maxY, y)) };
          if (item.height > 1.2 && Math.hypot(near.x - x, near.y - y) < 1.2 && [near, middle, ...corners(r)].some((p) => aside(p) < half * 0.9)) total -= 4;
          const off = aside(middle);
          if (off > half) continue;
          const d = Math.hypot(middle.x - x, middle.y - y);
          const seen = corners(r).filter((p) => aside(p) < half * 0.94).length / 4;
          const front = Math.max(0, dir.x * back.x + dir.y * back.y);
          // The bed or the sofa is what the picture is of; seen from behind it's nothing to look at.
          if (SEATED.has(item.kind) || item.kind === "kitchen_run" || item.kind === "cinema_screen") total += weight * (0.4 + 1.6 * seen) * Math.min(1, front * 1.6);
          else total += weight * seen * (0.35 + 0.65 * front);
          // Something tall or right at one's feet fills the picture.
          if (d < (item.height > 1.2 ? 1.6 : 0.9)) total -= 3;
        }
        // A light hanging just ahead of the eye is most of what one would see.
        for (const { position: p } of hanging) {
          const d = Math.hypot(p.x - x, p.y - y);
          if (d < 2.2 && aside(p) < half) total -= (2.2 - d) * 2;
        }
        for (const w of windows) if (aside({ x: (w.minX + w.maxX) / 2, y: (w.minY + w.maxY) / 2 }) < half * 0.8) total += 1.8;
        if (total > top + 1e-9) [top, best] = [total, { eye, dir }];
      }
    }
  }
  if (!best) return null;
  return {
    // Standing, over the backs of the rows in a cinema.
    eye: { ...best.eye, z: items.some((i) => i.item.kind === "cinema_screen") ? 1.85 : EYE_HEIGHT },
    target: { x: best.eye.x + best.dir.x * 3, y: best.eye.y + best.dir.y * 3, z: 0.95 },
    vfov: (2 * Math.atan(Math.tan(half) / aspect) * 180) / Math.PI,
  };
}

/** Across a pool to its far corner, from standing height beside it, so the water fills the foreground. */
function poolPose(level: Level, roomId: Id, ctx: NonNullable<ReturnType<typeof roomContext>>, aspect: number): CameraPose | null {
  const items = furnitureInRoom(level, roomId);
  const pool = items.find((i) => i.kind === "swimming_pool");
  if (!pool) return null;
  const rects = items.map(furnitureRect);
  const p = furnitureRect(pool);
  const middle = { x: (p.minX + p.maxX) / 2, y: (p.minY + p.maxY) / 2 };
  const { bounds: b } = ctx;
  let best: Point2 | null = null;
  let top = -Infinity;
  for (let x = b.minX + 0.35; x <= b.maxX - 0.349; x += 0.25) {
    for (let y = b.minY + 0.35; y <= b.maxY - 0.349; y += 0.25) {
      if (!standable(ctx.clear, rects, { x, y })) continue;
      const [dx, dy] = [x - middle.x, y - middle.y];
      const d = Math.hypot(dx, dy);
      const beside = items.filter((i) => i !== pool).some((i) => Math.hypot(i.position.x - x, i.position.y - y) < 1.3);
      // Well back from it, more along its length than across, with nothing right beside the camera.
      const along = pool.rotation % 180 === 0 ? Math.abs(dx) : Math.abs(dy);
      const total = d + along * 0.4 - (beside ? 2 : 0) - (Math.min(Math.abs(dx), Math.abs(dy)) < 0.8 ? 1 : 0);
      if (total > top + 1e-9) [top, best] = [total, { x, y }];
    }
  }
  if (!best) return null;
  return { eye: { ...best, z: 1.65 }, target: { ...middle, z: 0.35 }, vfov: (2 * Math.atan(Math.tan((SMALL_LENS * Math.PI) / 360) / aspect) * 180) / Math.PI };
}

/** A view of one room from inside it, or null if the room isn't on the plan; `stairs` are its floor's, from `flightsOf`. */
export function roomCameraPose(level: Level, roomId: Id, aspect: number, stairs: readonly Flight[] = []): CameraPose | null {
  const region = roomRegion(level, roomId);
  const ctx = roomContext(level, roomId);
  if (!region || !ctx) return null;
  const clear = region.clear;
  const flights = stairs.filter((f) => inside(ctx.clear, f.step));
  const narrow = Math.min(ctx.bounds.maxX - ctx.bounds.minX, ctx.bounds.maxY - ctx.bounds.minY) < SMALL;
  const swim = poolPose(level, roomId, ctx, aspect);
  if (swim) return swim;
  // An L-shaped hall is narrow whatever it measures corner to corner.
  if ((narrow || flights.length || level.rooms[roomId]?.type === "hall") && !furnitureInRoom(level, roomId).some((i) => SEATED.has(i.kind))) {
    const pose = smallRoomPose(level, roomId, ctx, aspect, flights);
    if (pose) return pose;
  }
  if (furnitureInRoom(level, roomId).length) {
    const pose = furnishedPose(level, roomId, ctx, aspect, flights);
    if (pose) return pose;
  }
  const blocked = furnitureInRoom(level, roomId).map(furnitureRect);
  const candidates = ctx.edges.filter((e) => edgeLength(e) >= 1.2);
  const edges = candidates.length ? candidates : ctx.edges;
  if (!edges.length) return null;
  let wall = edges[0];
  let best = -Infinity;
  for (const edge of edges) {
    const s = score(level, roomId, edge, ctx.windows.map((w) => w.rect));
    if (s > best + 1e-9) [best, wall] = [s, edge];
  }

  const mid = edgeMid(wall);
  const into = { x: -wall.normal.x, y: -wall.normal.y };
  // How far the room runs back from the wall.
  let reach = 0.2;
  while (reach < 20 && inside(clear, { x: mid.x + into.x * (reach + 0.1), y: mid.y + into.y * (reach + 0.1) })) reach += 0.1;
  const along = wall.horizontal ? { x: 1, y: 0 } : { x: 0, y: 1 };
  // Off to one side a little, for a more natural two-point view; try the side with more room first.
  const shift = edgeLength(wall) * 0.18;
  let eye: Point2 | null = null;
  for (const side of [1, -1, 0]) {
    for (let back = reach - CLEARANCE; back >= Math.min(1.2, reach / 2); back -= 0.1) {
      const p = { x: mid.x + into.x * back + along.x * shift * side, y: mid.y + into.y * back + along.y * shift * side };
      if (standable(clear, blocked, p)) {
        eye = p;
        break;
      }
    }
    if (eye) break;
  }
  eye ??= { x: mid.x + into.x * reach * 0.6, y: mid.y + into.y * reach * 0.6 };

  const distance = Math.hypot(eye.x - mid.x, eye.y - mid.y);
  const hfov = Math.min(90, Math.max(60, (2 * Math.atan((edgeLength(wall) / 2 + 0.3) / Math.max(distance, 0.5)) * 180) / Math.PI));
  const vfov = (2 * Math.atan(Math.tan((hfov * Math.PI) / 360) / aspect) * 180) / Math.PI;
  return { eye: { ...eye, z: EYE_HEIGHT }, target: { ...mid, z: TARGET_HEIGHT }, vfov };
}

/** The house from the street, across a front corner. */
export function exteriorCameraPose(level: Level, aspect: number): CameraPose {
  const env = analyzeEnvelope(level);
  const o = env.ok ? env.info.outsideRect : { minX: -5, minY: -5, maxX: 5, maxY: 5 };
  const c = { x: (o.minX + o.maxX) / 2, y: (o.minY + o.maxY) / 2 };
  const size = Math.max(o.maxX - o.minX, o.maxY - o.minY, 4);
  const rear = env.ok && level.rearWallId ? env.info.sideOfWall[level.rearWallId] : "north";
  // Away from the garden side, and a little to one side of straight on.
  const dir = { north: [-0.45, -1], south: [0.45, 1], east: [-1, 0.45], west: [1, -0.45] }[rear ?? "north"];
  const hfov = 50;
  return {
    eye: { x: c.x + dir[0] * size * 1.45, y: c.y + dir[1] * size * 1.45, z: 3 },
    target: { x: c.x, y: c.y, z: 1.2 },
    vfov: (2 * Math.atan(Math.tan((hfov * Math.PI) / 360) / aspect) * 180) / Math.PI,
  };
}

/** The whole house from above at an angle, as a dollhouse with the roof off. */
export function aerialCameraPose(level: Level, aspect: number): CameraPose {
  const env = analyzeEnvelope(level);
  const o = env.ok ? env.info.outsideRect : { minX: -5, minY: -5, maxX: 5, maxY: 5 };
  const c = { x: (o.minX + o.maxX) / 2, y: (o.minY + o.maxY) / 2 };
  const size = Math.max(o.maxX - o.minX, o.maxY - o.minY, 6);
  // Far enough back to frame the whole house with a margin of garden.
  const hfov = 50;
  return {
    eye: { x: c.x + size * 0.3, y: c.y - size * 1.05, z: size * 1.55 },
    target: { x: c.x, y: c.y + size * 0.02, z: 0 },
    vfov: (2 * Math.atan(Math.tan((hfov * Math.PI) / 360) / Math.min(aspect, 1.6)) * 180) / Math.PI,
  };
}

/** A camera stood where someone put it on the plan, at eye height, looking at the point they picked. */
export function spotCameraPose(spot: { eye: Point2; look: Point2 }, aspect: number, hfov = 75): CameraPose {
  const vfov = (2 * Math.atan(Math.tan((hfov * Math.PI) / 360) / aspect) * 180) / Math.PI;
  return { eye: { ...spot.eye, z: EYE_HEIGHT }, target: { ...spot.look, z: TARGET_HEIGHT }, vfov };
}

