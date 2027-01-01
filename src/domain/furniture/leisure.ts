import type { Rect } from "../geometry/vector";
import type { FurnitureKind, FurnitureRotation, Point2, RoomType } from "../plan/types";
import { FURNITURE_CATALOG } from "./catalog";
import type { Layout } from "./furnish";
import { backDirection, rotationFacing } from "./geometry";
import { best, freeSpots, wallSpots, type Placement, type WallSpot } from "./layout";

/**
 * How the rooms of a dream house are furnished: the pool with its loungers,
 * the gym, the cinema with its rows facing the screen, and the big living
 * rooms where the seating stands in the room instead of along its walls.
 * Same rules as the everyday rooms (furnish.ts): deterministic, on the
 * floor, clear of doors and of each other.
 */

const dist = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const centre = (r: Rect): Point2 => ({ x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 });
const tenth = (v: number) => Math.round(v * 10) / 10;
const noDoor = (s: WallSpot, weight = 3) => (s.edge.hasDoor ? -weight : 0);
const TURNS: FurnitureRotation[] = [0, 90, 180, 270];
/** A coarser grid than small rooms need; these are big. */
const STEP = 0.2;

const corners = (b: Rect): Point2[] => [
  { x: b.minX, y: b.minY },
  { x: b.maxX, y: b.minY },
  { x: b.maxX, y: b.maxY },
  { x: b.minX, y: b.maxY },
];

/** The distance from a point to the nearest wall. */
const toWall = (b: Rect, p: Point2) => Math.min(p.x - b.minX, b.maxX - p.x, p.y - b.minY, b.maxY - p.y);

function plants(l: Layout, count: number) {
  for (let i = 0; i < count; i++) {
    const others = l.placed.filter((p) => p.kind === "plant");
    l.add(best(freeSpots(l.ctx, "plant", [0], {}, STEP), (p) => -Math.min(...corners(l.ctx.bounds).map((c) => dist(c, p.position))) - (others.some((o) => dist(o.position, p.position) < 1.5) ? 5 : 0)));
  }
}

/** As many of a wall piece as `count`, each as wide as will go. */
function along(l: Layout, kind: FurnitureKind, widths: number[], count: number, score: (s: WallSpot) => number = () => 0): number {
  for (let i = 0; i < count; i++) {
    const spot = best(widths.flatMap((width) => wallSpots(l.ctx, kind, { width }, STEP)), (s) => s.width * 1.5 + (s.flush ? 1 : 0) + noDoor(s, 0.5) + score(s));
    if (!l.add(spot, i ? undefined : kind)) return i;
  }
  return count;
}

/** The biggest pool that leaves a walk all round it and, in a wide room, a side for loungers. */
function pool(l: Layout) {
  const b = l.ctx.bounds;
  const [w, d] = [b.maxX - b.minX, b.maxY - b.minY];
  const lying = w >= d;
  const [long, short] = lying ? [w, d] : [d, w];
  const rotation: FurnitureRotation = lying ? 0 : 90;
  const deck = short >= 6.4 ? 3.7 : 2;
  let made: Placement | null = null;
  for (let width = tenth(Math.min(25, long - 2.6 - (long > 11 ? 1.4 : 0))); !made && width >= 4; width = tenth(width - 0.6)) {
    for (const depth of [short - deck, short - deck - 0.6, short - deck - 1.2].map((v) => tenth(Math.min(6, v))).filter((v, i, all) => v >= 2.4 && all.indexOf(v) === i)) {
      // Pushed to one long side, so the wider deck is all on the other.
      const spots = freeSpots(l.ctx, "swimming_pool", [rotation], { width, depth }, STEP);
      made = best(spots, (p) => -Math.abs((lying ? p.position.x : p.position.y) - (lying ? centre(b).x : centre(b).y)) - (deck > 2 ? toWall(b, p.position) : dist(p.position, centre(b))));
      if (made) break;
    }
  }
  l.add(made, "swimming_pool");
  if (!made) return;
  const water = made;
  if (l.ctx.area >= 80) l.add(best(freeSpots(l.ctx, "hot_tub", [0], {}, STEP), (p) => -toWall(b, p.position) - Math.abs(dist(p.position, water.position) - 5) * 0.1));
  const wanted = deck > 2 ? Math.min(6, Math.max(2, Math.floor(water.width / 1.9))) : 2;
  for (let i = 0; i < wanted; i++) {
    const others = l.placed.filter((p) => p.kind === "lounger");
    // In a line facing the water, a small table's width apart.
    const spot = l.wall("lounger", (s) => {
      const near = others.length ? Math.min(...others.map((o) => dist(o.position, s.position))) : 1.1;
      const line = others.length && others[0].rotation === s.rotation ? 3 : 0;
      return noDoor(s, 0.5) + (s.edge.horizontal === lying ? 2.5 : 0) + line - Math.abs(near - 1.1) - (others.length ? 0 : s.offCentre * 0.2) - (l.windowOn(s.edge) ? 0 : 0.2) - Math.abs(dist(s.position, water.position)) * 0.05;
    });
    if (!l.add(spot)) break;
  }
  plants(l, 2);
}

/** A machine, its screen to the wall it stands by: a window for preference. */
function machine(l: Layout, kind: FurnitureKind, near: FurnitureKind[] = []) {
  const b = l.ctx.bounds;
  const beside = l.placed.filter((p) => near.includes(p.kind));
  const spots = freeSpots(l.ctx, kind, TURNS, {}, STEP);
  return l.add(
    best(spots, (p) => {
      const back = backDirection(p.rotation);
      const gap = back.x > 0 ? b.maxX - p.position.x : back.x < 0 ? p.position.x - b.minX : back.y > 0 ? b.maxY - p.position.y : p.position.y - b.minY;
      const edge = l.ctx.edges.find((e) => e.normal.x === back.x && e.normal.y === back.y && !e.hasDoor);
      const like = beside.length && beside[0].rotation === p.rotation ? 1.5 - Math.min(...beside.map((o) => dist(o.position, p.position))) * 0.6 : 0;
      return -gap * 1.2 + (edge && l.windowOn(edge) ? 1 : 0) + like;
    }),
  );
}

function gym(l: Layout) {
  machine(l, "treadmill");
  if (l.ctx.area >= 16) machine(l, "treadmill", ["treadmill"]);
  machine(l, "exercise_bike", ["treadmill"]);
  const rack = l.add(l.wallSized("dumbbell_rack", [2.4, 1.6, 1.2], (s) => s.width * 0.4 + noDoor(s, 1)));
  if (l.ctx.area >= 13) l.add(best(freeSpots(l.ctx, "weight_bench", TURNS, {}, STEP), (p) => (rack ? -dist(p.position, rack.position) * 0.5 : 0) - toWall(l.ctx.bounds, p.position) * 0.2));
  for (let i = 0; i < (l.ctx.area >= 24 ? 3 : l.ctx.area >= 16 ? 2 : 1); i++) {
    const others = l.placed.filter((p) => p.kind === "exercise_mat");
    l.add(best(freeSpots(l.ctx, "exercise_mat", others.length ? [others[0].rotation] : [0, 90], {}, STEP), (p) => (others.length ? -Math.min(...others.map((o) => dist(o.position, p.position))) : -toWall(l.ctx.bounds, p.position))));
  }
  if (l.ctx.area >= 18) plants(l, 1);
}

/** The screen on an end wall, and rows of seats facing it with a way past each side. */
function cinema(l: Layout) {
  const b = l.ctx.bounds;
  const long = Math.max(b.maxX - b.minX, b.maxY - b.minY);
  const screen = l.wallSized("cinema_screen", [4.4, 3.8, 3.2, 2.8, 2.2], (s) => s.width - s.offCentre * 2 + noDoor(s, 4) + (Math.abs((s.edge.horizontal ? b.maxY - b.minY : b.maxX - b.minX) - long) < 0.05 ? 4 : 0) - (l.windowOn(s.edge) ? 2 : 0));
  l.add(screen, "cinema_screen");
  if (!screen) return;
  const back = backDirection(screen.rotation);
  const facing = rotationFacing({ x: -back.x, y: -back.y });
  const across = screen.edge.to - screen.edge.from;
  const deep = screen.edge.horizontal ? b.maxY - b.minY : b.maxX - b.minX;
  const seat = 0.85;
  const spec = FURNITURE_CATALOG.cinema_seats;
  let rows = 0;
  // From the back wall forward, no closer to the screen than is comfortable.
  for (let away = deep - spec.depth / 2 - 0.4; away >= 2.6 && rows < 4; ) {
    let placed: Placement | null = null;
    for (let seats = Math.min(6, Math.floor((across - 1.3) / seat)); !placed && seats >= 2; seats--) {
      for (const shift of [0, -0.4, 0.4]) {
        const mid = (screen.edge.from + screen.edge.to) / 2 + shift;
        const at = (screen.edge.horizontal ? -back.y : -back.x) * away + screen.edge.line;
        placed = l.at("cinema_seats", screen.edge.horizontal ? { x: tenth(mid), y: tenth(at) } : { x: tenth(at), y: tenth(mid) }, facing, { width: seats * seat });
        if (placed) break;
      }
    }
    if (l.add(placed)) {
      rows++;
      away -= 1.5;
    } else away -= 0.2;
  }
  if (!rows) l.missing.push("cinema_seats");
}

function games(l: Layout) {
  const middle = centre(l.ctx.bounds);
  l.add(best(freeSpots(l.ctx, "pool_table", [0, 90], {}, STEP), (p) => -dist(p.position, middle) * 0.3), "pool_table");
  l.add(l.wallSized("bar_counter", [3.6, 3, 2.4, 1.8], (s) => s.width * 0.5 + noDoor(s, 2) + (l.windowOn(s.edge) ? -1.5 : 0) + (s.flush ? 0.5 : 0)));
  if (l.ctx.area >= 46) l.add(best(freeSpots(l.ctx, "table_tennis", [0, 90], {}, STEP), (p) => dist(p.position, middle) * 0.2));
  const sofa = l.add(l.wall("sofa_3", (s) => noDoor(s, 1.5) - s.offCentre * 0.1) ?? l.wall("sofa_2", (s) => noDoor(s, 1.5)));
  if (sofa) {
    const back = backDirection(sofa.rotation);
    l.add(l.at("coffee_table", { x: tenth(sofa.position.x - back.x * 1.2), y: tenth(sofa.position.y - back.y * 1.2) }, sofa.rotation));
  }
  plants(l, 1);
}

function library(l: Layout) {
  if (l.ctx.area >= 16) l.add(l.wall("fireplace", (s) => noDoor(s) - s.offCentre + (l.windowOn(s.edge) ? -2 : 0)));
  along(l, "bookcase", [3.2, 2.4, 1.8, 1.2, 0.9], l.ctx.area >= 20 ? 5 : 3);
  if (l.ctx.area >= 13) l.add(l.wall("desk", (s) => (l.windowOn(s.edge) ? 2 : 0) + noDoor(s, 1)));
  const middle = centre(l.ctx.bounds);
  const first = l.add(l.free("armchair", TURNS, (p) => -Math.abs(dist(p.position, middle) - 0.8)));
  if (!first) return;
  l.add(best(freeSpots(l.ctx, "armchair", TURNS, {}, STEP), (p) => -Math.abs(dist(p.position, first.position) - 1.5) + (p.rotation === first.rotation ? 0.3 : 0)));
}

function wineCellar(l: Layout) {
  if (l.ctx.area >= 13) l.add(best(freeSpots(l.ctx, "dining_set_4", [0, 90], {}, STEP), (p) => -dist(p.position, centre(l.ctx.bounds))));
  along(l, "wine_rack", [2.4, 1.8, 1.2, 0.8], 5);
}

function spa(l: Layout) {
  const b = l.ctx.bounds;
  l.add(l.wall("sauna", (s) => (s.flush ? 2 : 0) + noDoor(s)), "sauna");
  if (l.ctx.area >= 11) l.add(best(freeSpots(l.ctx, "hot_tub", [0], {}, STEP), (p) => -Math.min(...corners(b).map((c) => dist(c, p.position)))));
  l.add(l.wall("shower", (s) => (s.flush ? 2 : 0) + noDoor(s)));
  for (let i = 0; i < 2; i++) l.add(l.wall("lounger", (s) => noDoor(s, 1) + (l.windowOn(s.edge) ? 0.5 : 0)));
  plants(l, 1);
}

function dressing(l: Layout) {
  along(l, "wardrobe", [3, 2.4, 1.8, 1.2, 0.9], l.ctx.area >= 9 ? 4 : 2);
  if (l.ctx.area >= 6) l.add(l.wall("chest_of_drawers", (s) => noDoor(s, 1)));
  if (l.ctx.area >= 10) l.add(l.free("armchair", TURNS, (p) => -dist(p.position, centre(l.ctx.bounds))));
}

function playroom(l: Layout) {
  l.add(l.wall("sofa_2", (s) => noDoor(s) - s.offCentre * 0.2 + (l.windowOn(s.edge) ? 0.3 : 0)));
  along(l, "shelving", [2, 1.5, 1], 2);
  if (l.ctx.area >= 26) l.add(best(freeSpots(l.ctx, "table_tennis", [0, 90], {}, STEP), (p) => -dist(p.position, centre(l.ctx.bounds))));
  else for (let i = 0; i < 2; i++) l.add(best(freeSpots(l.ctx, "exercise_mat", [0], {}, STEP), (p) => -dist(p.position, centre(l.ctx.bounds))));
  l.add(l.wall("desk", (s) => (l.windowOn(s.edge) ? 2 : 0) + noDoor(s, 1)));
}

function pantry(l: Layout) {
  along(l, "shelving", [2.4, 2, 1.5, 1, 0.6], 3);
}

/** A room this big is furnished from its middle rather than its walls, m². */
export const GRAND_FROM = 38;

/**
 * Seating for a big living space: a fireplace or a TV on a wall away from the
 * kitchen, and a corner sofa and chairs gathered in front of it, standing
 * in the room. False when it doesn't work, and nothing is placed.
 */
export function grandSeating(l: Layout, awayFrom: Placement | null, fireplace: boolean): boolean {
  const kind: FurnitureKind = fireplace ? "fireplace" : "tv_unit";
  const sofas: FurnitureKind[] = ["corner_sofa", "sofa_3"];
  const focus = wallSpots(l.ctx, kind, {}, STEP)
    .filter((s) => !s.edge.hasDoor || s.edge.to - s.edge.from > 4)
    .sort((a, b) => value(b) - value(a));
  function value(s: WallSpot) {
    return noDoor(s, 1) - s.offCentre * 0.25 + (l.windowOn(s.edge) ? -0.8 : 0) + (awayFrom ? dist(s.position, awayFrom.position) * 0.6 : 0);
  }
  for (const spot of focus.slice(0, 40)) {
    const back = backDirection(spot.rotation);
    const facing = rotationFacing({ x: -back.x, y: -back.y });
    for (const sofa of sofas) {
      const size = FURNITURE_CATALOG[sofa];
      for (const gap of [2.6, 2.3, 3]) {
        const reach = spot.depth / 2 + gap + size.depth / 2;
        const at = l.at(sofa, { x: tenth(spot.position.x - back.x * reach), y: tenth(spot.position.y - back.y * reach) }, facing);
        if (!at) continue;
        // Something to walk round: not wedged a hand's width off a wall.
        l.add(spot);
        l.add(at);
        const side = { x: -back.y, y: back.x };
        const table = FURNITURE_CATALOG.coffee_table;
        const ahead = size.depth / 2 + 0.45 + table.depth / 2;
        const front = { x: at.position.x + back.x * ahead, y: at.position.y + back.y * ahead };
        l.add(l.at("coffee_table", { x: tenth(front.x), y: tenth(front.y) }, facing));
        for (const s of [1, -1]) {
          // A little nearer the fire than the table is, clear of the sofa.
          const chair = { x: tenth(front.x + side.x * s * (table.width / 2 + 0.9) + back.x * 0.2), y: tenth(front.y + side.y * s * (table.width / 2 + 0.9) + back.y * 0.2) };
          l.add(l.at("armchair", chair, rotationFacing({ x: side.x * s, y: side.y * s })));
        }
        return true;
      }
    }
  }
  return false;
}

/** What else a big living room holds once the seating is in. */
export function grandExtras(l: Layout) {
  if (l.ctx.area >= 48) l.add(best(freeSpots(l.ctx, "grand_piano", TURNS, {}, STEP), (p) => -Math.min(...corners(l.ctx.bounds).map((c) => dist(c, p.position)))));
  l.add(l.wall("bookcase", (s) => (s.flush ? 1 : 0) + noDoor(s, 1)));
  plants(l, 2);
}

export const LEISURE_RECIPES: Partial<Record<RoomType, (l: Layout) => void>> = {
  pool,
  gym,
  cinema,
  games,
  library,
  wine_cellar: wineCellar,
  spa,
  dressing,
  playroom,
  pantry,
};
