import { roomConnections } from "./analysis";
import { moveDoors } from "./moveDoors";
import { furnitureRect, rectOverlapArea } from "../furniture/geometry";
import { roomContext, rectInRoom, type RoomContext } from "../furniture/layout";
import { analyzeEnvelope } from "../geometry/envelope";
import { EPS, roundToPrecision } from "../geometry/numeric";
import { pointInRing, type Ring } from "../geometry/polygons";
import { levelKeepOut, risersFor, stairPlan, type StairPlan } from "../geometry/stairs";
import type { Rect } from "../geometry/vector";
import { STAIR_PRESET } from "../plan/defaults";
import { floorToFloor } from "../plan/levels";
import type { Id, PlanDocument, Point2, RoomType, Staircase } from "../plan/types";

/**
 * Where stairs up to a new floor could stand in the floor below as it is:
 * against a wall of a hall or living space, clear of every door, with the
 * room still walkable round them. Nothing on the floor below moves but the
 * furniture in their way. Pure and deterministic.
 */

export interface StairSpot {
  /** The stairs, without their floors: `fromLevelId` is the floor below. */
  staircase: Omit<Staircase, "id" | "toLevelId">;
  plan: StairPlan;
  roomId: Id;
  /** Lower is better. */
  cost: number;
  /** The house changed to make a place for them, when it had to be. */
  altered?: Altered;
}

export interface Altered {
  document: PlanDocument;
  /** The room that gave up space for the stairs, and whether that was all of it. */
  giver?: Id;
  gone?: true;
  /** Floor that furniture in these rooms has to leave. */
  cleared: Array<{ roomId: Id; rects: Rect[] }>;
}

/** What it costs to put the stairs in each kind of room; the rest never take them. */
const ROOM_COST: Partial<Record<RoomType, number>> = { hall: 0, living: 1.5, dining: 2.5, unspecified: 2, other: 2, kitchen_dining: 3, kitchen: 5, office: 7, bedroom: 9 };
/** Pieces plumbed in, which cost more to move out of the way. */
const FIXED: ReadonlySet<string> = new Set(["kitchen_run", "kitchen_island", "worktop"]);

export const STAIR_BASE = { width: STAIR_PRESET.width, going: STAIR_PRESET.going } as const;
/** In a room with floor on every side of them, stairs are in the way: only where nothing else fits. */
const ADRIFT = 12;
/** Taking them up from a living space in a house with a hall. */
const PAST_HALL = 12;

const STEP = 0.2;
/** Half the width of the way someone needs round the stairs, m. */
const WALKER = 0.3;
const CELL = 0.1;
/** Most spots returned, and most of the same room, shape and direction. */
const MAX_SPOTS = 48;
const MAX_ALIKE = 3;

/** The forms new stairs come in. */
export const STAIR_SHAPES: ReadonlyArray<Pick<Staircase, "shape" | "turn">> = [
  { shape: "straight" },
  { shape: "l", turn: "left" },
  { shape: "l", turn: "right" },
  { shape: "u", turn: "left" },
  { shape: "u", turn: "right" },
];

export const centre = (r: Rect): Point2 => ({ x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 });
export const shifted = (r: Rect, dx: number, dy: number): Rect => ({ minX: r.minX + dx, maxX: r.maxX + dx, minY: r.minY + dy, maxY: r.maxY + dy });
const bounding = (rects: readonly Rect[]): Rect => ({
  minX: Math.min(...rects.map((r) => r.minX)),
  minY: Math.min(...rects.map((r) => r.minY)),
  maxX: Math.max(...rects.map((r) => r.maxX)),
  maxY: Math.max(...rects.map((r) => r.maxY)),
});

/** Whether the straight line between two points passes through a rectangle. */
function crosses(p: Point2, q: Point2, r: Rect): boolean {
  let [t0, t1] = [0, 1];
  for (const [from, d, lo, hi] of [[p.x, q.x - p.x, r.minX, r.maxX], [p.y, q.y - p.y, r.minY, r.maxY]]) {
    if (Math.abs(d) < EPS) {
      if (from < lo || from > hi) return false;
      continue;
    }
    const [a, b] = [(lo - from) / d, (hi - from) / d];
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 <= t1;
}

/** Whether a rectangle lies inside a ring: its corners and its middle do, and no wall of the ring crosses it. */
export function rectInRing(r: Rect, ring: Ring): boolean {
  const i = { minX: r.minX + 0.004, maxX: r.maxX - 0.004, minY: r.minY + 0.004, maxY: r.maxY - 0.004 };
  const corners = [{ x: i.minX, y: i.minY }, { x: i.maxX, y: i.minY }, { x: i.maxX, y: i.maxY }, { x: i.minX, y: i.maxY }, centre(r)];
  if (!corners.every((p) => pointInRing(ring, p))) return false;
  return !ring.some((p, k) => crosses(p, ring[(k + 1) % ring.length], i));
}

/** Where someone could stand in a room, on a grid; `open` says whether they still can with the stairs in. */
function walkGrid(ctx: RoomContext, taken: readonly Rect[]) {
  const { bounds } = ctx;
  const nx = Math.max(1, Math.floor((bounds.maxX - bounds.minX) / CELL));
  const ny = Math.max(1, Math.floor((bounds.maxY - bounds.minY) / CELL));
  const at = (i: number, j: number): Point2 => ({ x: bounds.minX + (i + 0.5) * CELL, y: bounds.minY + (j + 0.5) * CELL });
  const body = (p: Point2): Rect => ({ minX: p.x - WALKER, maxX: p.x + WALKER, minY: p.y - WALKER, maxY: p.y + WALKER });
  const floor: boolean[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const b = body(at(i, j));
    floor.push(rectInRoom(ctx, b) && !taken.some((r) => rectOverlapArea(b, r) > EPS));
  }
  /** Whether every goal is reached from the first, walking round the stairs. */
  return (stairs: readonly Rect[], goals: readonly Rect[]): boolean => {
    const state = new Int8Array(nx * ny);
    const open = (k: number) => {
      if (!state[k]) state[k] = floor[k] && !stairs.some((r) => rectOverlapArea(body(at(k % nx, Math.floor(k / nx))), r) > EPS) ? 1 : 2;
      return state[k] === 1;
    };
    const cellsIn = (g: Rect) => {
      const out: number[] = [];
      for (let j = Math.max(0, Math.floor((g.minY - bounds.minY) / CELL)); j < ny && at(0, j).y <= g.maxY; j++)
        for (let i = Math.max(0, Math.floor((g.minX - bounds.minX) / CELL)); i < nx && at(i, j).x <= g.maxX; i++) if (open(j * nx + i)) out.push(j * nx + i);
      return out;
    };
    const targets = goals.map(cellsIn);
    if (targets.some((t) => !t.length)) return false;
    if (!targets.length) return true;
    const seen = new Uint8Array(nx * ny);
    const queue = [targets[0][0]];
    seen[queue[0]] = 1;
    while (queue.length) {
      const k = queue.pop()!;
      const i = k % nx;
      for (const n of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) {
        if (n < 0 || n >= nx * ny || seen[n] || !open(n)) continue;
        seen[n] = 1;
        queue.push(n);
      }
    }
    return targets.every((t) => t.some((k) => seen[k]));
  };
}

/** Places for stairs from floor `from` to the floor above it, best first. */
export function stairSpots(doc: PlanDocument, from: number, prefix = "stairs"): StairSpot[] {
  const below = doc.levels[from];
  const above = analyzeEnvelope(doc.levels[from + 1]);
  if (!above.ok) return [];
  const inside = above.info.insideRing;
  const middle = centre(above.info.axisRect);
  const risers = risersFor(floorToFloor(doc, from));
  const keepOut = levelKeepOut(doc, below.id);
  const taken = [...keepOut.bodies, ...keepOut.zones];
  const hasHall = Object.values(below.rooms).some((r) => r.type === "hall" && !r.locked);
  const doorIds = Object.values(below.openings).filter((o) => o.kind === "door").map((o) => o.id);
  const found: Array<StairSpot & { alike: string; clear: () => Altered | boolean }> = [];

  for (const room of Object.values(below.rooms)) {
    const roomCost = ROOM_COST[room.type];
    if (roomCost === undefined || room.locked) continue;
    const all = new Set(Object.keys(below.furniture));
    const ctx = roomContext(below, room.id, all);
    if (!ctx) continue;
    const near = (r: Rect) => r.maxX > ctx.bounds.minX && r.minX < ctx.bounds.maxX && r.maxY > ctx.bounds.minY && r.minY < ctx.bounds.maxY;
    const inHere = (z: Rect) => rectInRoom(ctx, z) || ctx.clear.some((p) => pointInRing(p.outer, centre(z)));
    const doors = ctx.doorZones.filter(inHere);
    // In a hall, doors to the rooms off it can move along to make space. Zones come in pairs, one each side of a door.
    const movable = room.type === "hall" ? new Set(roomConnections(below, room.id).filter((c) => c.kind === "door" && c.target.kind === "room").map((c) => c.openingId)) : null;
    const doorAt = new Map(ctx.doorZones.map((z, i) => [z, doorIds[i >> 1]]));
    const pieces = Object.values(below.furniture).map((f) => ({ rect: furnitureRect(f), cost: FIXED.has(f.kind) ? 2.5 : 0.4 })).filter((f) => near(f.rect));
    const xs = [...new Set(ctx.edges.filter((e) => !e.horizontal).map((e) => e.line))];
    const ys = [...new Set(ctx.edges.filter((e) => e.horizontal).map((e) => e.line))];
    let walk: ReturnType<typeof walkGrid> | null = null;

    for (const form of STAIR_SHAPES) {
      for (const rotation of [0, 90, 180, 270] as const) {
        const base = { ...STAIR_BASE, fromLevelId: below.id, ...form, rotation };
        const origin = stairPlan({ ...base, id: "", toLevelId: "", foot: { x: 0, y: 0 } }, risers);
        const b = origin.bounds;
        const [w, h] = [b.maxX - b.minX, b.maxY - b.minY];
        const flushX = xs.flatMap((x) => [x, x - w]);
        const flushY = ys.flatMap((y) => [y, y - h]);
        const spots = new Map<string, [number, number]>();
        const add = (x: number, y: number) => {
          const p: [number, number] = [roundToPrecision(x), roundToPrecision(y)];
          spots.set(p.join(), p);
        };
        for (const x of flushX) for (const y of flushY) add(x, y);
        for (const x of flushX) for (let y = ctx.bounds.minY; y <= ctx.bounds.maxY - h + EPS; y += STEP) add(x, y);
        for (const y of flushY) for (let x = ctx.bounds.minX; x <= ctx.bounds.maxX - w + EPS; x += STEP) add(x, y);
        for (const [x, y] of spots.values()) {
          const [dx, dy] = [x - b.minX, y - b.minY];
          const body = origin.footprint.map((r) => shifted(r, dx, dy));
          const departure = shifted(origin.departure, dx, dy);
          const arrival = shifted(origin.arrival, dx, dy);
          if (!rectInRoom(ctx, departure) || !body.every((r) => rectInRoom(ctx, r))) continue;
          const blocked = doors.filter((z) => body.some((r) => rectOverlapArea(r, z) > 0.005));
          if (blocked.some((z) => !movable?.has(doorAt.get(z)!)) || [...body, departure].some((r) => taken.some((z) => rectOverlapArea(r, z) > EPS))) continue;
          if (!rectInRing(arrival, inside) || !body.every((r) => rectInRing(r, inside))) continue;
          const box = bounding(body);
          const corner = xs.some((v) => Math.abs(v - box.minX) < 0.01 || Math.abs(v - box.maxX) < 0.01) && ys.some((v) => Math.abs(v - box.minY) < 0.01 || Math.abs(v - box.maxY) < 0.01);
          const top = centre(arrival);
          // Against the walls: all along one side of straight stairs, in a corner for the ones that turn.
          const along = (horizontal: boolean, lo: number, hi: number, from: number, to: number) =>
            ctx.edges.some((e) => e.horizontal === horizontal && (Math.abs(e.line - lo) < 0.01 || Math.abs(e.line - hi) < 0.01) && e.from <= from + 0.01 && e.to >= to - 0.01);
          const [besideX, besideY] = [along(false, box.minX, box.maxX, box.minY, box.maxY), along(true, box.minY, box.maxY, box.minX, box.maxX)];
          const tucked = form.shape === "straight" ? (h > w ? besideX : besideY) : besideX && besideY;
          const cost =
            roomCost +
            (room.type === "hall" || tucked ? 0 : ADRIFT) +
            (room.type !== "hall" && hasHall ? PAST_HALL : 0) +
            (body.reduce((sum, r) => sum + (r.maxX - r.minX) * (r.maxY - r.minY), 0) / ctx.area) * 6 +
            blocked.length * 0.6 +
            pieces.reduce((sum, f) => sum + ([...body, departure].some((r) => rectOverlapArea(r, f.rect) > 0.005) ? f.cost : 0), 0) +
            ctx.windows.reduce((sum, win) => sum + (body.some((r) => rectOverlapArea(r, win.rect) > 0.01) ? 0.8 : 0), 0) +
            Math.hypot(top.x - middle.x, top.y - middle.y) * 0.25 +
            (form.shape === "straight" ? 0 : 0.3) -
            (corner ? 0.5 : 0);
          const staircase = { ...base, foot: { x: roundToPrecision(dx), y: roundToPrecision(dy) } };
          found.push({
            staircase,
            plan: stairPlan({ ...staircase, id: "", toLevelId: "" }, risers),
            roomId: room.id,
            cost,
            alike: `${room.id}:${form.shape}:${form.turn ?? ""}:${rotation}`,
            clear: () => {
              const open = (zones: readonly Rect[]) => (walk ??= walkGrid(ctx, taken))(body, [departure, ...zones]);
              if (!blocked.length) return open(doors);
              const rest = doors.filter((z) => !blocked.includes(z));
              if (!open(rest)) return false;
              const moved = moveDoors(doc, from, room.id, [...new Set(blocked.map((z) => doorAt.get(z)!))], [...body, departure], prefix);
              return !!moved && open([...rest, ...moved.hallZones]) && { document: moved.document, cleared: moved.rooms };
            },
          });
        }
      }
    }
  }

  found.sort((a, b) => a.cost - b.cost || a.alike.localeCompare(b.alike) || a.staircase.foot.x - b.staircase.foot.x || a.staircase.foot.y - b.staircase.foot.y);
  const out: StairSpot[] = [];
  const kept = new Map<string, Point2[]>();
  for (const { alike, clear, ...spot } of found) {
    if (out.length >= MAX_SPOTS) break;
    const same = kept.get(alike) ?? [];
    // Alike ones a step apart lead to the same layouts upstairs.
    if (same.length >= MAX_ALIKE || same.some((p) => Math.hypot(p.x - spot.staircase.foot.x, p.y - spot.staircase.foot.y) < 0.9)) continue;
    const altered = clear();
    if (!altered) continue;
    kept.set(alike, [...same, spot.staircase.foot]);
    out.push(altered === true ? spot : { ...spot, altered });
  }
  return out;
}
