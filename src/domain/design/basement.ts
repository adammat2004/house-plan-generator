import { BASEMENT_PICKS } from "../brief/rooms";
import type { HouseBrief } from "../brief/schema";
import { applyCommand } from "../commands/apply";
import { BASEMENT_HEIGHT } from "../commands/handlers/levels";
import type { PlanCommand, PlanIssue } from "../commands/types";
import { validateDocument } from "../commands/validate";
import { FURNITURE_CATALOG } from "../furniture/catalog";
import { furnishPlanCommand } from "../furniture/furnish";
import { furnitureInRoom, rectInRoom, roomContext } from "../furniture/layout";
import { rectOverlapArea } from "../furniture/geometry";
import { analyzeEnvelope, type EnvelopeInfo, type EnvelopeSide } from "../geometry/envelope";
import { roundToPrecision } from "../geometry/numeric";
import { levelKeepOut, risersFor, stairPlan, staircasePlan, staircasesOf, type StairPlan } from "../geometry/stairs";
import type { Rect } from "../geometry/vector";
import { DEFAULT_HOUSE, DOOR_PRESET, STAIR_PRESET } from "../plan/defaults";
import { floorToFloor, levelView, spliceLevel } from "../plan/levels";
import type { Furniture, Id, PlanDocument, Point2, RoomType, Staircase } from "../plan/types";
import { roomAtPoint } from "./analysis";
import { planBand, toLayout, type BandFrame, type BandPlan, type Unit } from "./bandPlanner";
import { displacedText, makeWay, makeWayCommand, NOTHING_DISPLACED, type Displaced, type Way } from "./makeWay";
import { emitLayout } from "./layoutEmitter";
import { ROOM_KINDS } from "./roomRules";
import { stairRecesses } from "./stairHall";
import { stairSpots } from "./stairSpots";

/**
 * A basement that arrives ready to use: stairs down from the hall, and a
 * pool, gym, cinema or whatever was asked for laid out round the foot of
 * them. It lies under the house, and runs on under the garden when the rooms
 * need more floor than the house has. The rooms upstairs stay, except that
 * one beside the hall may give up a corner for the stairs, as when a floor is
 * added on top (`fillFloor`).
 */

/** What a basement can be asked for. */
export const BASEMENT_ROOMS = ["pool", "gym", "cinema", "games", "spa", "wine_cellar", "library", "playroom", "bathroom", "storage"] as const;
export type BasementRoom = (typeof BASEMENT_ROOMS)[number];

/** The leisure rooms a brief picked, as rooms for its basement: with none picked, the usual ones. */
export function basementRoomsOf(brief: HouseBrief): BasementRoom[] {
  return BASEMENT_PICKS.filter((id) => brief.rooms?.[id]).map((id) => (id === "games_room" ? "games" : (id as BasementRoom)));
}

export const BASEMENT_ROOM_NAME: Record<BasementRoom, string> = {
  pool: "Swimming Pool",
  gym: "Gym",
  cinema: "Cinema",
  games: "Games Room",
  spa: "Spa",
  wine_cellar: "Wine Cellar",
  library: "Library",
  playroom: "Playroom",
  bathroom: "Shower Room",
  storage: "Plant Room",
};

const AREA: Record<BasementRoom, number> = {
  pool: ROOM_KINDS.pool.target,
  gym: ROOM_KINDS.gym.target,
  cinema: ROOM_KINDS.cinema.target,
  games: ROOM_KINDS.games.target,
  spa: ROOM_KINDS.spa.target,
  wine_cellar: ROOM_KINDS.wine_cellar.target,
  library: ROOM_KINDS.library.target,
  playroom: ROOM_KINDS.playroom.target,
  bathroom: 5,
  storage: 8,
};

/** Least width along the hall, least depth, how central, and the least width of one that takes a whole end. */
const SHAPE: Record<BasementRoom, Pick<Unit, "minWidth" | "minDepth" | "rank" | "end" | "firm">> = {
  pool: { minWidth: 7.6, minDepth: 4.7, rank: 0.9, end: 4.9, firm: 0.7 },
  gym: { minWidth: 3.2, minDepth: 3, rank: 0.4, firm: 0.7 },
  cinema: { minWidth: 3.6, minDepth: 3.6, rank: 0.7, end: 3.8 },
  games: { minWidth: 4.2, minDepth: 3.8, rank: 0.3, end: 4.3, firm: 0.6 },
  spa: { minWidth: 2.5, minDepth: 2.6, rank: 0.6 },
  wine_cellar: { minWidth: 1.8, minDepth: 2.2, rank: 0.2 },
  library: { minWidth: 3, minDepth: 3, rank: 0.3, firm: 0.7 },
  playroom: { minWidth: 3, minDepth: 3, rank: 0.4, firm: 0.7 },
  bathroom: { minWidth: 1.8, minDepth: 2, rank: 0.2 },
  storage: { minWidth: 1.6, minDepth: 1.8, rank: 0.8, firm: 0.4 },
};

const HALL = 1.3;
/** Floor kept to walk past stairs that stand in the hall, m. */
const PASS = 1.05;
/** How far a basement may run on under the garden, m. */
const UNDER_GARDEN = 9;
/** Rooms a basement gets when none are asked for, by how much floor there is: each is added while there's space. */
const USUAL: readonly BasementRoom[] = ["cinema", "gym", "bathroom", "games", "wine_cellar", "spa", "storage", "library", "playroom"];
/** What's added when the rooms asked for would rattle about, most useful first. */
const PADDING: readonly BasementRoom[] = ["bathroom", "storage", "games", "wine_cellar", "gym", "cinema", "spa", "playroom", "library"];
/** Most of a room's usual size it's stretched to before another room is added. */
const STRETCH = 1.45;
/** Hall, stairs and walls on top of the rooms. */
const GROSS = 1.24;
const BUILDS = 5;

export interface FilledBasement {
  document: PlanDocument;
  levelId: Id;
  /** Whether it has rooms and stairs; when not, it's the bare floor. */
  filled: boolean;
  rooms: string[];
  /** Rooms asked for that found no place. */
  missing: BasementRoom[];
  /** Where the stairs go down from, when they're new. */
  stairsIn?: string;
  /** How far it runs on past the back of the house, m; 0 when it doesn't. */
  underGarden: number;
  displaced: Displaced;
}

export type AddedBasement = ({ ok: true } & FilledBasement) | { ok: false; issues: PlanIssue[] };

/** Stairs down to the basement: the record, less its floors, and the house changed to take them. */
interface Descent {
  staircase: Omit<Staircase, "id" | "fromLevelId" | "toLevelId">;
  plan: StairPlan;
  cost: number;
  /** The house's own stairs carried on down. */
  carries?: Id;
  roomId?: Id;
  house: PlanDocument;
  cleared: Array<{ roomId: Id; rects: Rect[] }>;
}

const same = (a: Rect, b: Rect, by = 0.02) => Math.abs(a.minX - b.minX) < by && Math.abs(a.maxX - b.maxX) < by && Math.abs(a.minY - b.minY) < by && Math.abs(a.maxY - b.maxY) < by;
const bounding = (rects: readonly Rect[]): Rect => ({ minX: Math.min(...rects.map((r) => r.minX)), minY: Math.min(...rects.map((r) => r.minY)), maxX: Math.max(...rects.map((r) => r.maxX)), maxY: Math.max(...rects.map((r) => r.maxY)) });
const centre = (r: Rect): Point2 => ({ x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 });

/** The same flight climbed the other way: it arrives where `s` set off. Null when it doesn't come out the same. */
function reversed(s: Omit<Staircase, "id" | "fromLevelId" | "toLevelId">, risers: number): { staircase: Descent["staircase"]; plan: StairPlan } | null {
  const ids = { id: "", fromLevelId: "", toLevelId: "" };
  const up = stairPlan({ ...s, ...ids }, risers);
  const turns = s.shape === "straight" ? [undefined] : (["left", "right"] as const);
  for (const turn of turns) {
    for (const rotation of [0, 90, 180, 270] as const) {
      const base = { shape: s.shape, ...(turn ? { turn } : {}), rotation, width: s.width, going: s.going };
      const at0 = stairPlan({ ...base, ...ids, foot: { x: 0, y: 0 } }, risers);
      const foot = { x: roundToPrecision(up.departure.minX - at0.arrival.minX), y: roundToPrecision(up.departure.minY - at0.arrival.minY) };
      const plan = stairPlan({ ...base, ...ids, foot }, risers);
      if (same(plan.arrival, up.departure) && same(plan.bounds, up.bounds)) return { staircase: { ...base, foot }, plan };
    }
  }
  return null;
}

/** The ways down from the ground floor, best first: the house's own stairs carried on down, then new ones from the hall. */
function descents(doc: PlanDocument, height: number, prefix: string): Descent[] {
  const ground = doc.levels[0];
  const out: Descent[] = [];
  const risers = risersFor(height);
  for (const s of staircasesOf(doc).filter((x) => x.fromLevelId === ground.id)) {
    const plan = staircasePlan(doc, s);
    if (plan.risers < risers) continue;
    // What comes up under the flight has to come out onto open floor.
    const roomId = roomAtPoint(ground, centre(plan.arrival));
    const ctx = roomId ? roomContext(ground, roomId, new Set(Object.keys(ground.furniture))) : null;
    const type = roomId ? ground.rooms[roomId].type : null;
    if (!ctx || !rectInRoom(ctx, plan.arrival) || (type !== "hall" && type !== "living" && type !== "kitchen_dining" && type !== "dining")) continue;
    const crowded = ctx.doorZones.some((z) => rectOverlapArea(z, plan.arrival) > 0.3);
    out.push({ staircase: s, plan, cost: (type === "hall" ? -6 : -2) + (crowded ? 1.5 : 0), carries: s.id, roomId: roomId!, house: doc, cleared: [{ roomId: roomId!, rects: [plan.arrival] }] });
  }
  // New stairs are looked for as if up to a floor just like the ground floor, then turned round.
  const copy = applyCommand({ ...doc, basement: undefined, levels: [{ ...ground, defaultWallHeight: roundToPrecision(height - DEFAULT_HOUSE.floorThickness) }], staircases: undefined }, { type: "addLevel", idPrefix: `${prefix}-look` });
  if (!copy.ok) return out;
  const look: PlanDocument = { ...copy.document, ...(doc.staircases ? { staircases: doc.staircases } : {}) };
  // The house's stairs still stand in the way, whichever floor they reach.
  look.staircases = Object.fromEntries(staircasesOf(doc).filter((s) => s.fromLevelId === ground.id).map((s) => [s.id, { ...s, toLevelId: copy.document.levels[1].id }]));
  for (const spot of [...stairSpots(look, 0, prefix), ...stairRecesses(look, 0, prefix)].sort((a, b) => a.cost - b.cost).slice(0, 40)) {
    const back = reversed(spot.staircase, risers);
    if (!back) continue;
    const changed = spot.altered?.document.levels[0];
    const house = changed ? { ...doc, levels: [{ ...changed, defaultWallHeight: ground.defaultWallHeight }, ...doc.levels.slice(1)] } : doc;
    out.push({ ...back, cost: spot.cost, roomId: spot.roomId, house, cleared: [{ roomId: spot.roomId, rects: [...back.plan.footprint, back.plan.arrival] }, ...(spot.altered?.cleared ?? [])] });
  }
  // Losing the kitchen costs more than a worse place for the stairs.
  return out.map((way) => ({ ...way, cost: way.cost + wayFor(doc, way, way.plan, "way").reduce((sum, w) => sum + w.loss + (w.removed.some((l) => /^(kitchen units|fridge)/.test(l)) ? 20 : 0), 0) })).sort((a, b) => a.cost - b.cost);
}

/** How the furniture on the ground floor makes way for the stairs, room by room. */
function wayFor(before: PlanDocument, way: Pick<Descent, "house" | "cleared">, plan: StairPlan, prefix: string) {
  const was = before.levels[0];
  const now = way.house.levels[0];
  const { bodies, zones } = levelKeepOut(before, was.id);
  const keepOut = { bodies: [...bodies, ...plan.footprint], zones: [...zones, plan.arrival] };
  return way.cleared.map(({ roomId, rects }, i) => (now.rooms[roomId] ? makeWay(now, roomId, rects, keepOut, `${prefix}${i}`, furnitureInRoom(was, roomId)) : emptied(furnitureInRoom(was, roomId))));
}

/** A room given up for the stairs takes its furniture with it. */
const emptied = (pieces: readonly Furniture[]): Way => ({
  moved: [],
  smaller: [],
  removed: pieces.map((f) => FURNITURE_CATALOG[f.kind].label.replace(/^(?!TV)./, (c) => c.toLowerCase())),
  remove: pieces.map((f) => f.id),
  add: [],
  loss: 8,
});

/** Ways to run the hall past the foot of the stairs, in a floor `w` by `d` with the stairs at `stairs` and their first step reached from `foot`. */
export function framesFor(w: number, d: number, stairs: Rect, foot: Rect, leastRow = 2.4): BandFrame[] {
  const out: BandFrame[] = [];
  const margin = 0.05;
  const all = bounding([stairs, foot]);
  const add = (f: BandFrame) => {
    const [g0, g1] = f.gallery;
    // A sliver of a row is hall instead.
    const lo = g0 < 0.3 ? 0 : g0;
    const hi = d - g1 < 0.3 ? d : g1;
    if ((lo > 0 && lo < leastRow) || (hi < d && d - hi < leastRow) || (lo === 0 && hi === d)) return;
    if (lo === 0 && f.bay) return;
    out.push({ ...f, gallery: [roundToPrecision(lo), roundToPrecision(hi)] });
  };
  // The stairs in a bay off the hall.
  const facing = foot.maxY >= stairs.maxY - 0.01;
  for (let k = 0; k <= 10; k++) {
    const g0 = roundToPrecision(stairs.maxY + margin + k * 0.3);
    if (g0 + HALL > d + 0.01) break;
    for (const side of facing ? [0] : [-1, 1]) {
      const from = Math.max(0, all.minX - margin - (side < 0 ? PASS : 0));
      const to = Math.min(w, all.maxX + margin + (side > 0 ? PASS : 0));
      if (side < 0 && all.minX - margin - PASS < 0) continue;
      if (side > 0 && all.maxX + margin + PASS > w) continue;
      const start = Math.max(0, all.minY - margin);
      const [b0, b1] = [from < 0.3 ? 0 : from, w - to < 0.3 ? w : to];
      if ((b0 > 0 && b0 < 1.8) || (b1 < w && w - b1 < 1.8)) continue;
      add({ width: w, depth: d, gallery: [g0, Math.min(d, g0 + HALL)], bay: { from: roundToPrecision(b0), to: roundToPrecision(b1), start: start < 0.6 ? 0 : roundToPrecision(start) } });
    }
  }
  // The stairs standing in the hall, along it.
  if (all.maxX - all.minX > all.maxY - all.minY) {
    for (const [below, above] of [[0, PASS], [PASS, 0]]) {
      const g0 = all.minY - margin - below;
      const g1 = all.maxY + margin + above;
      if (g0 < -0.01 || g1 > d + 0.01) continue;
      add({ width: w, depth: d, gallery: [Math.max(0, g0), Math.min(d, g1)], keep: [Math.max(0, all.minX - 0.2), Math.min(w, all.maxX + 0.2)] });
    }
  }
  return out;
}

/** How the hall can run: along x or y, and with the stairs' side first or last. */
const VIEWS = (["x", "y"] as const).flatMap((axis) => [false, true].map((flip) => ({ axis, flip })));

/** The local frame of a view of rectangle `r`: rects in and out of it. */
export function viewOf(r: Rect, { axis, flip }: { axis: "x" | "y"; flip: boolean }) {
  const w = axis === "x" ? r.maxX - r.minX : r.maxY - r.minY;
  const d = axis === "x" ? r.maxY - r.minY : r.maxX - r.minX;
  const [u0, v0] = axis === "x" ? [r.minX, r.minY] : [r.minY, r.minX];
  const v = (lo: number, hi: number): [number, number] => (flip ? [d - hi, d - lo] : [lo, hi]);
  return {
    w: roundToPrecision(w),
    d: roundToPrecision(d),
    local: (q: Rect): Rect => {
      const [a0, a1, b0, b1] = axis === "x" ? [q.minX, q.maxX, q.minY, q.maxY] : [q.minY, q.maxY, q.minX, q.maxX];
      const [c0, c1] = v(b0 - v0, b1 - v0);
      return { minX: a0 - u0, maxX: a1 - u0, minY: c0, maxY: c1 };
    },
    world: (q: Rect): Rect => {
      const [c0, c1] = v(q.minY, q.maxY);
      const [a0, a1, b0, b1] = [q.minX + u0, q.maxX + u0, c0 + v0, c1 + v0].map(roundToPrecision);
      return axis === "x" ? { minX: a0, maxX: a1, minY: b0, maxY: b1 } : { minX: b0, maxX: b1, minY: a0, maxY: a1 };
    },
  };
}

const typeOf = (room: BasementRoom): RoomType => room;

/** The rooms as units, the shower room taken out of the corner of the biggest of the others. */
function unitsFor(rooms: readonly BasementRoom[]): Unit[] {
  const counts = new Map<BasementRoom, number>();
  const units = rooms.map((room): Unit => {
    const n = (counts.get(room) ?? 0) + 1;
    counts.set(room, n);
    const name = room === "storage" && n > 1 ? `Store${n > 2 ? ` ${n - 1}` : ""}` : n > 1 ? `${BASEMENT_ROOM_NAME[room]} ${n}` : BASEMENT_ROOM_NAME[room];
    return { main: { key: `${room}${n}`, type: typeOf(room), name, target: AREA[room] }, ...SHAPE[room] };
  });
  const small = units.filter((u) => u.main.type === "bathroom" || u.main.type === "storage");
  const hosts = units.filter((u) => u.main.type === "gym" || u.main.type === "games" || u.main.type === "cinema" || u.main.type === "playroom" || u.main.type === "library");
  for (const u of small) {
    // The gym is the place for the showers.
    const host = hosts.filter((h) => !h.nook).sort((a, b) => (u.main.type === "bathroom" ? Number(b.main.type === "gym") - Number(a.main.type === "gym") : 0) || b.main.target - a.main.target)[0];
    if (!host) continue;
    host.nook = { room: u.main, into: "gallery" };
    units.splice(units.indexOf(u), 1);
  }
  return units;
}

const total = (rooms: readonly BasementRoom[]) => rooms.reduce((s, r) => s + AREA[r], 0) * GROSS;

/** Rooms to put in when none were asked for: as many of the usual ones as the floor takes. */
function usualFor(area: number): BasementRoom[] {
  const out: BasementRoom[] = [];
  for (const r of USUAL) if (total([...out, r]) <= area * 1.12) out.push(r);
  return out.length ? out : ["gym"];
}

/** The floor the basement covers, on wall centrelines: under the house, and on under the garden as far as the rooms need. */
function floorFor(info: EnvelopeInfo, rear: EnvelopeSide, rooms: readonly BasementRoom[]): { rect: Rect; beyond: number } {
  const r = info.axisRect;
  const area = (r.maxX - r.minX) * (r.maxY - r.minY);
  const need = total(rooms) * 0.94;
  const across = rear === "north" || rear === "south" ? r.maxX - r.minX : r.maxY - r.minY;
  const extra = need > area ? Math.min(UNDER_GARDEN, Math.ceil(((need - area) / across) * 2) / 2) : 0;
  return {
    beyond: extra,
    rect: { minX: r.minX - (rear === "west" ? extra : 0), maxX: r.maxX + (rear === "east" ? extra : 0), minY: r.minY - (rear === "south" ? extra : 0), maxY: r.maxY + (rear === "north" ? extra : 0) },
  };
}

interface Option {
  way: Descent;
  plan: BandPlan;
  world: (r: Rect) => Rect;
  cost: number;
}

/** A basement under the house with stairs down to it and rooms in it; `rooms` are those wanted, or the usual ones. */
export function addFilledBasement(document: PlanDocument, idPrefix: string, want: { rooms?: readonly BasementRoom[] } = {}): AddedBasement {
  const ground = document.levels[0];
  const env = analyzeEnvelope(ground);
  // As high as it can be with the flight under the house's stairs no longer than theirs.
  const floor = DEFAULT_HOUSE.floorThickness;
  const above = document.levels.length > 1 && staircasesOf(document).some((s) => s.fromLevelId === ground.id);
  const own = above ? risersFor(floorToFloor(document, 0)) : 0;
  const wallHeight = above ? Math.min(BASEMENT_HEIGHT, Math.floor((own * STAIR_PRESET.maxRise - floor) * 20) / 20) : BASEMENT_HEIGHT;
  const bare = applyCommand(document, { type: "addBasement", wallHeight, idPrefix: `${idPrefix}l` });
  if (!bare.ok) return { ok: false, issues: bare.issues };
  const none: AddedBasement = { ok: true, document: bare.document, levelId: bare.document.basement!.id, filled: false, rooms: [], missing: [...(want.rooms ?? [])], underGarden: 0, displaced: NOTHING_DISPLACED };
  if (!env.ok) return none;
  const rear: EnvelopeSide = (ground.rearWallId && env.info.sideOfWall[ground.rearWallId]) || "north";
  const r = env.info.axisRect;
  const under = (r.maxX - r.minX) * (r.maxY - r.minY);
  const ways = descents(document, wallHeight + floor, idPrefix);
  if (!ways.length) return none;

  let rooms = want.rooms?.length ? [...want.rooms] : usualFor(under);
  const missing: BasementRoom[] = [];
  // Rooms are only left out when no arrangement takes them all: the smallest go first.
  while (rooms.length) {
    const { rect, beyond } = floorFor(env.info, rear, rooms);
    const area = (rect.maxX - rect.minX) * (rect.maxY - rect.minY);
    // Rooms enough that none has to be much bigger than it should be.
    const padded = [...rooms];
    for (const p of PADDING) if (total(padded) * STRETCH < area && (!padded.includes(p) || p === "storage") && total([...padded, p]) <= area * 1.1) padded.push(p);
    const options = arrange(ways, rect, unitsFor(padded));
    for (const [i, option] of options.entries()) {
      const built = build(document, option, rect, env.info.externalThickness, beyond, wallHeight, `${idPrefix}${i}`);
      if (built) return { ...built, missing };
    }
    const [least] = [...rooms].sort((a, b) => AREA[a] - AREA[b]);
    rooms = rooms.filter((x, i) => i !== rooms.indexOf(least));
    missing.push(least);
  }
  return none;
}

/** The best arrangements over every way down and every way to run the hall. */
function arrange(ways: readonly Descent[], rect: Rect, units: readonly Unit[]): Option[] {
  const options: Option[] = [];
  const seen = new Map<string, number>();
  for (const way of ways) {
    // A step or two along makes no difference down there; the first few places in each room do.
    const key = `${way.roomId}:${way.staircase.shape}:${way.staircase.rotation}`;
    const tried = seen.get(key) ?? 0;
    if (tried >= 2 || seen.size > 10) continue;
    seen.set(key, tried + 1);
    const inside = { minX: rect.minX + 0.14, maxX: rect.maxX - 0.14, minY: rect.minY + 0.14, maxY: rect.maxY - 0.14 };
    const needs = bounding([...way.plan.footprint, way.plan.departure]);
    if (needs.minX < inside.minX || needs.maxX > inside.maxX || needs.minY < inside.minY || needs.maxY > inside.maxY) continue;
    for (const v of VIEWS) {
      const view = viewOf(rect, v);
      for (const frame of framesFor(view.w, view.d, view.local(way.plan.bounds), view.local(way.plan.departure))) {
        for (const plan of planBand(frame, units)) options.push({ way, plan, world: view.world, cost: plan.cost + way.cost * 0.6 });
      }
    }
  }
  return options.sort((a, b) => a.cost - b.cost).slice(0, BUILDS);
}

function build(document: PlanDocument, { way, plan, world }: Option, rect: Rect, thickness: number, beyond: number, wallHeight: number, prefix: string): ({ ok: true } & FilledBasement) | null {
  const half = thickness / 2;
  const corners: Point2[] = [
    { x: rect.minX - half, y: rect.minY - half },
    { x: rect.maxX + half, y: rect.minY - half },
    { x: rect.maxX + half, y: rect.maxY + half },
    { x: rect.minX - half, y: rect.maxY + half },
  ].map((p) => ({ x: roundToPrecision(p.x), y: roundToPrecision(p.y) }));
  const dug = applyCommand(way.house, { type: "addBasement", outline: corners, wallHeight, idPrefix: `${prefix}l` });
  if (!dug.ok) return null;
  let doc = dug.document;
  const levelId = doc.basement!.id;
  const foot = way.plan.departure;
  const shell = { ...levelView(doc, levelId), staircases: undefined };
  const emitted = emitLayout(shell, toLayout({ ...plan, rooms: plan.rooms.map((r) => ({ ...r, window: "none" as const, gardenDoor: undefined })) }, "basement", world, "Basement Hall"), {
    prefix: `${prefix}b`,
    hallWidth: HALL,
    doorWidth: DOOR_PRESET.width,
    naturalLight: false,
    upper: true,
    windowsLater: true,
    doorAvoid: way.plan.footprint,
    wayIn: centre(foot),
  });
  if (!emitted.ok) return null;
  // No daylight down here: windows given to a long stretch of hall go.
  const level = emitted.document.levels[0];
  const openings = Object.fromEntries(Object.entries(level.openings).filter(([, o]) => o.kind !== "window"));
  doc = spliceLevel(doc, levelId, { ...emitted.document, levels: [{ ...level, openings }] });
  const down: PlanCommand = way.carries
    ? { type: "updateStairs", staircaseId: way.carries, changes: { fromLevelId: levelId } }
    : { type: "addStairs", staircase: { ...way.staircase, id: `${prefix}stairs`, fromLevelId: levelId, toLevelId: doc.levels[0].id } as Staircase };
  const joined = applyCommand(doc, down);
  if (!joined.ok || validateDocument(joined.document).length) return null;
  doc = joined.document;
  // Furniture upstairs makes way for the stairs.
  const ground = doc.levels[0];
  let displaced: Displaced = NOTHING_DISPLACED;
  for (const made of wayFor(document, way, way.plan, `${prefix}m`)) {
    if (!made.remove.length) continue;
    const moved = applyCommand(doc, makeWayCommand(ground.id, made));
    if (!moved.ok) continue;
    doc = moved.document;
    displaced = { moved: [...displaced.moved, ...made.moved], smaller: [...displaced.smaller, ...made.smaller], removed: [...displaced.removed, ...made.removed] };
  }
  const furnish = furnishPlanCommand(doc, `${prefix}f`, false, levelId);
  const furnished = furnish && applyCommand(doc, furnish);
  if (furnished?.ok) doc = furnished.document;
  return {
    ok: true,
    document: doc,
    levelId,
    filled: true,
    rooms: Object.values(doc.basement!.rooms).filter((x) => x.type !== "hall").map((x) => x.name),
    missing: [],
    ...(way.carries ? {} : { stairsIn: way.roomId ? ground.rooms[way.roomId]?.name : undefined }),
    underGarden: beyond,
    displaced,
  };
}

/** What a new basement holds and what changed for it, in words. */
export function basementText(b: Pick<FilledBasement, "rooms" | "stairsIn" | "underGarden" | "displaced" | "filled">): string {
  if (!b.filled) return "It's one open floor: no place was found for stairs down from the hall, so add them where you want them.";
  const list = b.rooms.length > 1 ? `${b.rooms.slice(0, -1).join(", ")} and ${b.rooms[b.rooms.length - 1]}` : b.rooms[0];
  return [
    `The basement has ${list}.`,
    b.stairsIn ? `The stairs go down from ${b.stairsIn}.` : "The stairs carry on down to it.",
    ...(b.underGarden ? [`It runs ${b.underGarden} m on under the garden to make space.`] : []),
    displacedText(b.displaced),
  ]
    .filter(Boolean)
    .join(" ");
}

