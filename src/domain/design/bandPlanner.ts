import type { Rect } from "../geometry/vector";
import { roundToPrecision } from "../geometry/numeric";
import type { RoomType } from "../plan/types";
import { ROOM_RULES } from "./roomRules";
import type { LabeledRoom, LayoutPlan } from "./wingLayout";

/**
 * Lays out a big rectangular floor the way large houses are: a gallery runs
 * across it, rooms stand in deep rows either side, an entrance or stair bay
 * breaks into the row on one side, and one big room may take a whole end of
 * the floor. Used for mansions (`grandPlanner`) and for basements
 * (`basement`), whose stairs are already somewhere.
 *
 * Local frame: u runs along the gallery, v across it from one long side
 * ("front") to the other. Everything is on wall centrelines. Pure and
 * deterministic; the result is a `LayoutPlan` for `emitLayout`.
 */

export interface BandRoom {
  key: string;
  type: RoomType;
  name: string;
  target: number;
  /** Doors out to the garden, where it reaches it. */
  gardenDoor?: boolean;
}

/** A room and the small rooms that belong with it, placed as one. */
export interface Unit {
  main: BandRoom;
  /** Small rooms in a strip down its side: one on the outside wall, one on the gallery. Both open into the main room; `nearOff` puts the gallery one off the gallery instead. */
  strip?: { far?: BandRoom; near?: BandRoom; nearOff?: "gallery" };
  /** A small room taken out of its corner by the gallery, opening onto the gallery or (an ensuite) into the room. */
  nook?: { room: BandRoom; into: "gallery" | "room" };
  /** Least width along the gallery of the main room, m, and least depth. */
  minWidth: number;
  minDepth: number;
  /** 0 belongs by the entrance, 1 at the far ends. */
  rank: number;
  /** The side of the gallery it's better on. */
  side?: "front" | "rear";
  /** How much a size that isn't the one asked for matters (1 is usual). */
  firm?: number;
  /** Can take a whole end of the floor, at least this wide, m. */
  end?: number;
}

/** Where the gallery runs and what breaks into the rows. */
export interface BandFrame {
  /** Overall size. */
  width: number;
  depth: number;
  /** The gallery's two sides. */
  gallery: [number, number];
  /** The part of the front row that's hall: the entrance, or the stairs. */
  bay?: { from: number; to: number; /** Where the hall in it starts, from the front wall; what's in front goes to the room beside. */ start: number };
  /** Hall the gallery mustn't stop short of: stairs standing in it. */
  keep?: [number, number];
}

export interface BandPlan {
  cost: number;
  rooms: LabeledRoom[];
  hall: Rect[];
}

interface Region {
  from: number;
  to: number;
  /** The side by the gallery and the outside wall. */
  near: number;
  far: number;
  side: "front" | "rear" | "end";
  /** Where the entrance is, seen from here. */
  centre: number;
}

const snap = (v: number) => roundToPrecision(Math.round(v / 0.05) * 0.05);
const stripRooms = (u: Unit) => [u.strip?.far, u.strip?.near].filter((r): r is BandRoom => !!r);
export const unitArea = (u: Unit) => u.main.target + (u.nook?.room.target ?? 0) + stripRooms(u).reduce((s, r) => s + r.target, 0);

/** The strip's width in a row this deep. */
const stripWidth = (u: Unit, depth: number, scale = 1) => {
  const rooms = stripRooms(u);
  if (!rooms.length) return 0;
  return snap(Math.min(3.6, Math.max(rooms.length > 1 ? 1.9 : 1.8, (rooms.reduce((s, r) => s + r.target, 0) * scale) / depth)));
};

const nookSize = (room: BandRoom, depth: number): [number, number] => {
  const deep = snap(Math.min(depth - 2, Math.max(1.6, Math.sqrt(room.target) * 1.1)));
  return [snap(Math.max(room.type === "wc" ? 1.2 : 1.7, room.target / deep)), deep];
};

/** The least a unit takes along the gallery in a row this deep; Infinity when the row is too shallow for it. */
function leastWidth(u: Unit, depth: number): number {
  if (depth < u.minDepth - 0.01) return Infinity;
  const nook = u.nook ? nookSize(u.nook.room, depth)[0] + 1.4 : 0;
  return Math.max(u.minWidth, nook) + stripWidth(u, depth, 0.85);
}

/** Widths along a row, in proportion to the areas wanted but never below the least; null if they don't fit. */
function widthsFor(units: readonly Unit[], length: number, depth: number): number[] | null {
  const least = units.map((u) => leastWidth(u, depth));
  if (least.reduce((a, b) => a + b, 0) > length + 1e-6) return null;
  const want = units.map(unitArea);
  const fixed = units.map(() => false);
  for (;;) {
    const free = length - least.reduce((s, w, i) => s + (fixed[i] ? w : 0), 0);
    const total = want.reduce((s, a, i) => s + (fixed[i] ? 0 : a), 0);
    const widths = want.map((a, i) => (fixed[i] ? least[i] : (a / total) * free));
    const short = widths.findIndex((w, i) => !fixed[i] && w < least[i] - 1e-9);
    if (short < 0) return widths;
    fixed[short] = true;
  }
}

function regionsOf(f: BandFrame, ends: { left: number; right: number }): Region[] {
  const [a, b] = [ends.left, f.width - ends.right];
  const centre = f.bay ? (f.bay.from + f.bay.to) / 2 : (a + b) / 2;
  const [g0, g1] = f.gallery;
  const out: Region[] = [];
  if (ends.left) out.push({ from: 0, to: ends.left, near: 0, far: f.depth, side: "end", centre });
  if (g0 > 0) {
    if (f.bay) {
      if (f.bay.from > a) out.push({ from: a, to: f.bay.from, near: g0, far: 0, side: "front", centre });
      if (f.bay.to < b) out.push({ from: f.bay.to, to: b, near: g0, far: 0, side: "front", centre });
    } else out.push({ from: a, to: b, near: g0, far: 0, side: "front", centre });
  }
  if (g1 < f.depth) out.push({ from: a, to: b, near: g1, far: f.depth, side: "rear", centre });
  if (ends.right) out.push({ from: b, to: f.width, near: 0, far: f.depth, side: "end", centre });
  return out;
}

/** What a row costs: rooms far from their size, too long for their width, or on the wrong side. */
function rowCost(units: readonly Unit[], r: Region, scale: number): number {
  const depth = Math.abs(r.far - r.near);
  const widths = widthsFor(units, r.to - r.from, depth);
  if (!widths) return Infinity;
  let cost = 0;
  units.forEach((u, i) => {
    const firm = u.firm ?? 1;
    const off = Math.log((widths[i] * depth) / (unitArea(u) * scale));
    // A room smaller than it should be is worse than one with space to spare.
    cost += firm * off * off * (off < 0 ? 14 : 7);
    const main = widths[i] - stripWidth(u, depth, scale);
    const long = Math.max(main, depth) / Math.max(0.1, Math.min(main, depth));
    const most = Math.min(ROOM_RULES[u.main.type].maxProportion, 2.4);
    if (long > most) cost += (long - most) * 4;
    else if (long > 1.7) cost += (long - 1.7) * 0.8;
    if (u.side && r.side !== "end" && u.side !== r.side) cost += 1.6;
  });
  return cost;
}

/** Orders a row: what belongs by the entrance nearest it, the rest outwards. */
function ordered(units: readonly Unit[], r: Region): Unit[] {
  const byRank = [...units].sort((a, b) => a.rank - b.rank || a.main.key.localeCompare(b.main.key));
  if (r.centre <= r.from) return byRank;
  if (r.centre >= r.to) return byRank.reverse();
  const out: Unit[] = [];
  byRank.forEach((u, i) => (i % 2 ? out.push(u) : out.unshift(u)));
  return out;
}

const MIN_FRONTAGE = 1.4;

/** The rooms of one unit in its slot. `inner` is the end of the slot nearer the entrance, where its small rooms go. */
function draw(u: Unit, from: number, to: number, r: Region, inner: "from" | "to", scale: number): { rooms: LabeledRoom[]; door: number } {
  const depth = Math.abs(r.far - r.near);
  const dir = Math.sign(r.far - r.near);
  const box = (a: number, b: number, c: number, d: number): Rect => ({ minX: snap(Math.min(a, b)), maxX: snap(Math.max(a, b)), minY: snap(Math.min(c, d)), maxY: snap(Math.max(c, d)) });
  const label = (room: BandRoom, rects: Rect[], extra: Partial<LabeledRoom> = {}): LabeledRoom => ({
    key: room.key,
    kind: "room",
    name: room.name,
    type: room.type,
    target: Math.round(room.target * 10) / 10,
    window: ROOM_RULES[room.type].window,
    rects,
    ...(room.gardenDoor ? { gardenDoor: true } : {}),
    ...extra,
  });
  const small = (room: BandRoom, rects: Rect[], extra: Partial<LabeledRoom>): LabeledRoom => label(room, rects, { ...(room.type === "ensuite" ? { kind: "ensuite", of: u.main.key } : {}), ...extra });
  const out: LabeledRoom[] = [];
  const sw = stripWidth(u, depth, scale);
  const [s0, s1] = inner === "from" ? [from, from + sw] : [to - sw, to];
  const [m0, m1] = inner === "from" ? [from + sw, to] : [from, to - sw];
  const { far, near, nearOff } = u.strip ?? {};
  if (far && near) {
    const share = Math.min(0.68, Math.max(0.36, near.target / (near.target + far.target)));
    const cut = snap(r.near + dir * depth * share);
    out.push(small(near, [box(s0, s1, r.near, cut)], nearOff ? { links: [u.main.key] } : { via: u.main.key }), small(far, [box(s0, s1, cut, r.far)], { via: u.main.key }));
  } else if (far || near) out.push(small((far ?? near)!, [box(s0, s1, r.near, r.far)], nearOff && near ? { links: [u.main.key] } : { via: u.main.key }));
  let rects = [box(m0, m1, r.near, r.far)];
  let door = inner === "from" ? m0 : m1;
  if (u.nook) {
    const [nw, nd] = nookSize(u.nook.room, depth);
    const [n0, n1] = inner === "from" ? [m0, m0 + nw] : [m1 - nw, m1];
    const cut = r.near + dir * nd;
    out.push(small(u.nook.room, [box(n0, n1, r.near, cut)], u.nook.into === "room" ? { via: u.main.key } : {}));
    rects = inner === "from" ? [box(n1, m1, r.near, r.far), box(n0, n1, cut, r.far)] : [box(m0, n0, r.near, r.far), box(n0, n1, cut, r.far)];
    door = inner === "from" ? n1 : n0;
  }
  return { rooms: [label(u.main, rects), ...out], door };
}

export interface BandOptions {
  /** Most plans returned. */
  keep?: number;
  /** Whether a room may take a whole end of the floor. */
  ends?: boolean;
}

/** The best ways to put the units in this frame, best first; none if they don't fit. */
export function planBand(frame: BandFrame, units: readonly Unit[], { keep = 1, ends = true }: BandOptions = {}): BandPlan[] {
  const total = units.reduce((s, u) => s + unitArea(u), 0);
  const choices: Array<{ taken?: Unit; left?: Unit; right?: Unit; ends: { left: number; right: number } }> = [{ ends: { left: 0, right: 0 } }];
  const hallArea = (left: number, right: number) => (frame.width - left - right) * (frame.gallery[1] - frame.gallery[0]) + (frame.bay ? (frame.bay.to - frame.bay.from) * (frame.gallery[0] - frame.bay.start) : 0);
  if (ends) {
    const [lo, hi] = [Math.min(frame.bay?.from ?? Infinity, frame.keep?.[0] ?? Infinity, frame.width - 2), Math.max(frame.bay?.to ?? 0, frame.keep?.[1] ?? 0, 2)];
    for (const unit of units.filter((x) => x.end && !x.nook && !x.strip)) {
      const u = { ...unit, minWidth: unit.end! };
      const scale = (frame.width * frame.depth - hallArea(0, 0)) / total;
      for (const k of [0.9, 1.05]) {
        const w = snap(Math.max(leastWidth(u, frame.depth), (unitArea(u) * scale * k) / frame.depth));
        if (w <= lo - 0.2) choices.push({ taken: unit, left: u, ends: { left: w, right: 0 } });
        if (w <= frame.width - hi - 0.2) choices.push({ taken: unit, right: u, ends: { left: 0, right: w } });
      }
    }
  }
  const found: Array<{ cost: number; regions: Region[]; rows: Unit[][]; scale: number; ends: { left: number; right: number } }> = [];
  let worst = Infinity;
  for (const choice of choices) {
    const regions = regionsOf(frame, choice.ends);
    const area = regions.reduce((s, r) => s + (r.to - r.from) * Math.abs(r.far - r.near), 0);
    const scale = area / total;
    const rows: Unit[][] = regions.map(() => []);
    let base = (hallArea(choice.ends.left, choice.ends.right) / (frame.width * frame.depth)) * 10;
    regions.forEach((r, i) => {
      const u = r.side === "end" ? (r.from === 0 ? choice.left : choice.right) : undefined;
      if (!u) return;
      rows[i].push(u);
      base += rowCost(rows[i], r, scale);
    });
    const open = regions.map((r, i) => i).filter((i) => regions[i].side !== "end");
    const room = open.map((i) => (regions[i].to - regions[i].from) * Math.abs(regions[i].far - regions[i].near));
    const rest = units.filter((u) => u !== choice.taken).sort((a, b) => unitArea(b) - unitArea(a) || a.main.key.localeCompare(b.main.key));
    const load = open.map(() => 0);
    const place = (k: number) => {
      if (k === rest.length) {
        let cost = base;
        for (const i of open) {
          // A row with nothing in it is wasted floor.
          cost += rows[i].length ? rowCost(ordered(rows[i], regions[i]), regions[i], scale) : Infinity;
          if (cost >= worst) return;
        }
        found.push({ cost, regions, rows: rows.map((row, i) => ordered(row, regions[i])), scale, ends: choice.ends });
        if (found.length > keep * 6) {
          found.sort((a, b) => a.cost - b.cost);
          found.length = keep * 6;
          worst = found[found.length - 1].cost;
        }
        return;
      }
      const u = rest[k];
      open.forEach((i, j) => {
        const depth = Math.abs(regions[i].far - regions[i].near);
        if (depth < u.minDepth - 0.01) return;
        if (load[j] + unitArea(u) * scale > room[j] * 1.45 && load[j] > 0) return;
        load[j] += unitArea(u) * scale;
        rows[i].push(u);
        place(k + 1);
        rows[i].pop();
        load[j] -= unitArea(u) * scale;
      });
    };
    if (base < worst) place(0);
  }
  found.sort((a, b) => a.cost - b.cost);
  const out: BandPlan[] = [];
  for (const f of found) {
    if (out.length >= keep) break;
    if (!Number.isFinite(f.cost)) break;
    out.push({ cost: f.cost, ...drawn(frame, f) });
  }
  return out;
}

function drawn(frame: BandFrame, { regions, rows, scale, ends }: { regions: Region[]; rows: Unit[][]; scale: number; ends: { left: number; right: number } }): { rooms: LabeledRoom[]; hall: Rect[] } {
  const rooms: LabeledRoom[] = [];
  const [g0, g1] = frame.gallery;
  const span = { from: ends.left, to: frame.width - ends.right };
  /** The gallery stops where the last doors off it are, and the rooms at the ends take the rest. */
  const need = { from: [] as number[], to: [] as number[] };
  const last: { from: LabeledRoom[]; to: LabeledRoom[] } = { from: [], to: [] };
  let front: LabeledRoom | null = null;
  regions.forEach((r, i) => {
    const depth = Math.abs(r.far - r.near);
    const widths = widthsFor(rows[i], r.to - r.from, depth)!;
    let at = r.from;
    rows[i].forEach((u, k) => {
      const to = k === rows[i].length - 1 ? r.to : snap(at + widths[k]);
      const inner = r.side === "end" ? "from" : (at + to) / 2 >= r.centre ? "from" : "to";
      const made = draw(u, at, to, r, inner, scale);
      rooms.push(...made.rooms);
      const [main] = made.rooms;
      if (r.side !== "end") {
        if (at === span.from) {
          need.from.push(inner === "to" ? made.door - MIN_FRONTAGE : at);
          if (inner === "to") last.from.push(main);
        }
        if (to === span.to) {
          need.to.push(inner === "from" ? made.door + MIN_FRONTAGE : to);
          if (inner === "from") last.to.push(main);
        }
        if (frame.bay && r.side === "front" && (to === frame.bay.from || at === frame.bay.to) && (!front || main.type !== "ensuite")) front ??= main;
      }
      at = to;
    });
  });
  const keep = [Math.min(frame.keep?.[0] ?? Infinity, frame.bay?.from ?? Infinity), Math.max(frame.keep?.[1] ?? 0, frame.bay?.to ?? 0)];
  let [from, to] = [span.from, span.to];
  if (!ends.left && last.from.length) {
    const cut = snap(Math.min(...need.from, keep[0]));
    if (cut - from >= 0.8) {
      last.from[last.from.length - 1].rects.push({ minX: from, maxX: cut, minY: g0, maxY: g1 });
      from = cut;
    }
  }
  if (!ends.right && last.to.length) {
    const cut = snap(Math.max(...need.to, keep[1]));
    if (to - cut >= 0.8) {
      last.to[last.to.length - 1].rects.push({ minX: cut, maxX: to, minY: g0, maxY: g1 });
      to = cut;
    }
  }
  const hall: Rect[] = [{ minX: from, maxX: to, minY: g0, maxY: g1 }];
  if (frame.bay) {
    const { from: b0, to: b1, start } = frame.bay;
    const beside = front as LabeledRoom | null;
    hall.push({ minX: b0, maxX: b1, minY: beside ? start : 0, maxY: g0 });
    if (beside && start > 0) beside.rects.push({ minX: b0, maxX: b1, minY: 0, maxY: start });
  }
  return { rooms, hall };
}

/** A plan's rooms and hall as a layout, through the local frame's mapping to the plan. */
export function toLayout(plan: Pick<BandPlan, "rooms" | "hall" | "cost">, id: string, world: (r: Rect) => Rect, hallName = "Hall"): LayoutPlan {
  const hall: LabeledRoom = { key: "hall", kind: "hall", name: hallName, type: "hall", window: "none", rects: plan.hall.map(world) };
  return { id, arrangement: id, cornerDoors: false, rooms: [hall, ...plan.rooms.map((r) => ({ ...r, rects: r.rects.map(world) }))], fringe: [], notes: [], score: plan.cost };
}
