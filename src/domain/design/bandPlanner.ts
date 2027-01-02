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
  /** Rooms it also has a door to, where they stand side by side. */
  links?: string[];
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
  /** The room it should stand next to, by key. */
  beside?: string;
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

export interface Region {
  from: number;
  to: number;
  /** The side by the gallery and the outside wall. */
  near: number;
  far: number;
  side: "front" | "rear" | "end";
  /** Where the entrance is, seen from here. */
  centre: number;
  /** Runs up the plan rather than across it: in a wing. */
  turned?: boolean;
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
  return shareOut(units.map((u) => leastWidth(u, depth)), units.map(unitArea), length);
}

/** Written as plain loops: it runs for every way of filling a row. */
function shareOut(least: readonly number[], want: readonly number[], length: number): number[] | null {
  const n = least.length;
  let free = length;
  let total = 0;
  let used = 0;
  for (let i = 0; i < n; i++) {
    used += least[i];
    total += want[i];
  }
  if (used > length + 1e-6) return null;
  const widths = new Array<number>(n).fill(-1);
  for (let again = true; again; ) {
    again = false;
    for (let i = 0; i < n; i++) {
      if (widths[i] >= 0 || (want[i] / total) * free >= least[i] - 1e-9) continue;
      widths[i] = least[i];
      free -= least[i];
      total -= want[i];
      again = true;
      break;
    }
  }
  for (let i = 0; i < n; i++) if (widths[i] < 0) widths[i] = (want[i] / total) * free;
  return widths;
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

/** What pricing a unit in a row needs, worked out once per row. */
interface Priced {
  unit: Unit;
  least: number;
  want: number;
  strip: number;
  /** The longest shape its main room should have. */
  most: number;
  firm: number;
  /** On the side it's not suited to. */
  astray: boolean;
}

const pricedIn = (r: Region, scale: number) => (u: Unit): Priced => {
  const depth = Math.abs(r.far - r.near);
  return { unit: u, least: leastWidth(u, depth), want: unitArea(u), strip: stripWidth(u, depth, scale), most: Math.min(ROOM_RULES[u.main.type].maxProportion, 2.4), firm: u.firm ?? 1, astray: !!u.side && r.side !== "end" && u.side !== r.side };
};

/** What a row costs: rooms far from their size, too long for their width, or on the wrong side. */
function rowCost(row: readonly Priced[], r: Region, scale: number): number {
  const depth = Math.abs(r.far - r.near);
  const widths = shareOut(row.map((p) => p.least), row.map((p) => p.want), r.to - r.from);
  if (!widths) return Infinity;
  let cost = 0;
  for (let i = 0; i < row.length; i++) {
    const { want, strip, most, firm, astray } = row[i];
    const off = Math.log((widths[i] * depth) / (want * scale));
    // A room smaller than it should be is worse than one with space to spare.
    cost += firm * off * off * (off < 0 ? 14 : 7);
    const main = widths[i] - strip;
    const long = Math.max(main, depth) / Math.max(0.1, Math.min(main, depth));
    if (long > most) cost += 0.6 + (long - most) * 5;
    else if (long > 1.7) cost += (long - 1.7) * 0.8;
    if (astray) cost += 1.6;
    const { beside } = row[i].unit;
    if (beside && !row.some((p) => p.unit.main.key === beside)) cost += 2;
  }
  return cost;
}

/** Orders a row: what belongs by the entrance nearest it, the rest outwards. */
function ordered(units: readonly Unit[], r: Region): Unit[] {
  const byRank = [...units].sort((a, b) => a.rank - b.rank || a.main.key.localeCompare(b.main.key));
  if (r.centre <= r.from) return together(byRank);
  if (r.centre >= r.to) return together(byRank.reverse());
  const out: Unit[] = [];
  byRank.forEach((u, i) => (i % 2 ? out.push(u) : out.unshift(u)));
  return together(out);
}

/** Every set of units (as bits) that a row can hold for less than `limit`, cheapest first. */
function rowSets(units: readonly Unit[], r: Region, scale: number, limit: number, [least, most]: readonly [number, number]): Array<{ mask: number; cost: number }> {
  const room = (r.to - r.from) * Math.abs(r.far - r.near);
  const areas = units.map((u) => unitArea(u) * scale);
  const priced = units.map(pricedIn(r, scale));
  const out: Array<{ mask: number; cost: number }> = [];
  const after = areas.map((_, k) => areas.slice(k).reduce((a, b) => a + b, 0)).concat(0);
  /** Every room in a row is out by about as much as the row is, which already says how good it can be. */
  const atBest = (load: number, firm: number) => Math.log(room / load) ** 2 * 7 * firm;
  const add = (k: number, mask: number, load: number, width: number, firm: number, row: Priced[]) => {
    if (load + after[k] < room * least && row.length + units.length - k > 1) return;
    if (k === units.length) {
      if (!row.length || atBest(load, firm) >= limit) return;
      const cost = rowCost(row, r, scale);
      if (cost < limit) out.push({ mask, cost });
      return;
    }
    if (width + priced[k].least <= r.to - r.from + 1e-6 && (!row.length || load + areas[k] <= room * most)) {
      row.push(priced[k]);
      add(k + 1, mask | (1 << k), load + areas[k], width + priced[k].least, firm + priced[k].firm, row);
      row.pop();
    }
    add(k + 1, mask, load, width, firm, row);
  };
  add(0, 0, 0, 0, 0, []);
  return out.sort((a, b) => a.cost - b.cost);
}

/** With more rooms than this on a floor, trying every way to share them out takes too long. */
const MANY = 12;

/** A good way to share many rooms out over the rows: the biggest first into the emptiest row, then moved and swapped while that helps. */
function settle(units: readonly Unit[], regions: readonly Region[], scale: number): { rows: Unit[][]; cost: number } | null {
  const size = regions.map((r) => (r.to - r.from) * Math.abs(r.far - r.near));
  const priced = regions.map((r) => units.map(pricedIn(r, scale)));
  const at = units.map(() => 0);
  const load = regions.map(() => 0);
  for (const i of units.map((_, k) => k).sort((a, b) => unitArea(units[b]) - unitArea(units[a]))) {
    const fits = regions.map((_, j) => j).filter((j) => Number.isFinite(priced[j][i].least));
    if (!fits.length) return null;
    at[i] = fits.reduce((a, b) => (size[b] - load[b] > size[a] - load[a] ? b : a));
    load[at[i]] += unitArea(units[i]) * scale;
  }
  // A row too short for its rooms is priced by how much too short, so there's a way back from it.
  const price = (j: number) => {
    const row = priced[j].filter((_, i) => at[i] === j);
    if (!row.length) return 1000;
    const cost = rowCost(row, regions[j], scale);
    return Number.isFinite(cost) ? cost : 100 + Math.min(1000, row.reduce((s, p) => s + p.least, 0) - (regions[j].to - regions[j].from)) * 10;
  };
  let costs = regions.map((_, j) => price(j));
  const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
  const better = (): boolean => {
    const now = sum(costs);
    const after = (...touched: number[]) => costs.map((c, j) => (touched.includes(j) ? price(j) : c));
    for (let i = 0; i < units.length; i++) {
      const a = at[i];
      for (let j = 0; j < regions.length; j++) {
        if (j === a) continue;
        at[i] = j;
        const next = after(a, j);
        if (sum(next) < now - 1e-6) return (costs = next), true;
        at[i] = a;
      }
      for (let k = i + 1; k < units.length; k++) {
        const b = at[k];
        if (b === a) continue;
        [at[i], at[k]] = [b, a];
        const next = after(a, b);
        if (sum(next) < now - 1e-6) return (costs = next), true;
        [at[i], at[k]] = [a, b];
      }
    }
    return false;
  };
  for (let step = 0; step < 200 && better(); step++);
  const cost = sum(costs);
  return cost >= 100 ? null : { rows: regions.map((_, j) => units.filter((_, i) => at[i] === j)), cost };
}

/** Rooms that belong side by side, put so. */
function together(row: Unit[]): Unit[] {
  for (const u of [...row]) {
    const other = u.beside ? row.findIndex((x) => x.main.key === u.beside) : -1;
    if (other < 0 || Math.abs(other - row.indexOf(u)) === 1) continue;
    row.splice(row.indexOf(u), 1);
    const at = row.findIndex((x) => x.main.key === u.beside);
    row.splice(at < row.length / 2 ? at : at + 1, 0, u);
  }
  return row;
}

const MIN_FRONTAGE = 1.4;

const same = (r: Rect): Rect => r;
/** A rect with across and up changed over. */
export const turn = (r: Rect): Rect => ({ minX: r.minY, maxX: r.maxY, minY: r.minX, maxY: r.maxX });

/** The rooms of one unit in its slot. `inner` is the end of the slot nearer the entrance, where its small rooms go. */
function draw(u: Unit, from: number, to: number, r: Region, inner: "from" | "to", scale: number): { rooms: LabeledRoom[]; door: number } {
  const depth = Math.abs(r.far - r.near);
  const dir = Math.sign(r.far - r.near);
  const box = (a: number, b: number, c: number, d: number): Rect => (r.turned ? turn : same)({ minX: roundToPrecision(Math.min(a, b)), maxX: roundToPrecision(Math.max(a, b)), minY: roundToPrecision(Math.min(c, d)), maxY: roundToPrecision(Math.max(c, d)) });
  const label = (room: BandRoom, rects: Rect[], extra: Partial<LabeledRoom> = {}): LabeledRoom => ({
    key: room.key,
    kind: "room",
    name: room.name,
    type: room.type,
    target: Math.round(room.target * 10) / 10,
    window: ROOM_RULES[room.type].window,
    rects,
    ...(room.gardenDoor ? { gardenDoor: true } : {}),
    ...(room.links ? { links: room.links } : {}),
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
    out.push(small(u.nook.room, [box(n0, n1, r.near, cut)], u.nook.into === "room" ? { via: u.main.key } : u.nook.room.type === "utility" ? { links: [u.main.key] } : {}));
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
  /** Only plans that cost less than this. */
  under?: number;
}

/** The best ways to put the units in this frame, best first; none if they don't fit. */
export function planBand(frame: BandFrame, units: readonly Unit[], { keep = 1, ends = true, under = Infinity }: BandOptions = {}): BandPlan[] {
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
  let worst = under;
  // With many rooms there are many ways to fill a row well: only close fits are looked at, unless there are none.
  const fits = units.length > 10 ? ([[0.9, 1.1], [0.7, 1.3]] as const) : ([[0.5, 1.45]] as const);
  for (const [fit, choice] of fits.flatMap((f) => choices.map((c) => [f, c] as const))) {
    if (fit !== fits[0] && found.length) break;
    const regions = regionsOf(frame, choice.ends);
    const area = regions.reduce((s, r) => s + (r.to - r.from) * Math.abs(r.far - r.near), 0);
    const scale = area / total;
    const rows: Unit[][] = regions.map(() => []);
    let base = (hallArea(choice.ends.left, choice.ends.right) / (frame.width * frame.depth)) * 10;
    regions.forEach((r, i) => {
      const u = r.side === "end" ? (r.from === 0 ? choice.left : choice.right) : undefined;
      if (!u) return;
      rows[i].push(u);
      base += rowCost(rows[i].map(pricedIn(r, scale)), r, scale);
    });
    if (base >= worst) continue;
    const open = regions.map((_, i) => i).filter((i) => regions[i].side !== "end");
    const rest = units.filter((u) => u !== choice.taken).sort((a, b) => unitArea(b) - unitArea(a) || a.main.key.localeCompare(b.main.key));
    const all = (1 << rest.length) - 1;
    // What a row costs depends only on what's in it: price every set of rooms a row could hold, then find the rows that share them all out.
    if (rest.length > MANY) {
      const best = settle(rest, open.map((i) => regions[i]), scale);
      if (!best || base + best.cost >= worst) continue;
      open.forEach((i, j) => (rows[i] = ordered(best.rows[j], regions[i])));
      found.push({ cost: base + best.cost, regions, rows: rows.map((row) => [...row]), scale, ends: choice.ends });
      continue;
    }
    const sets = open.map((i) => rowSets(rest, regions[i], scale, worst - base, fit));
    if (sets.some((list) => !list.length)) continue;
    const take = (masks: number[], cost: number) => {
      open.forEach((i, j) => (rows[i] = ordered(rest.filter((_, k) => masks[j] & (1 << k)), regions[i])));
      found.push({ cost, regions, rows: rows.map((row) => [...row]), scale, ends: choice.ends });
      if (found.length < keep * 6) return;
      found.sort((a, b) => a.cost - b.cost);
      found.length = keep * 6;
      worst = found[found.length - 1].cost;
    };
    const last = new Map(sets[sets.length - 1].map((x) => [x.mask, x.cost]));
    const share = (j: number, used: number, cost: number, masks: number[]) => {
      if (j === sets.length - 1) {
        const c = last.get(all & ~used);
        if (c !== undefined && cost + c < worst) take([...masks, all & ~used], cost + c);
        return;
      }
      for (const x of sets[j]) {
        if (cost + x.cost >= worst) break;
        if (!(x.mask & used)) share(j + 1, used | x.mask, cost + x.cost, [...masks, x.mask]);
      }
    };
    share(0, 0, base, []);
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

/** A hall that rows of rooms open off, in a house with wings. */
export interface Spine {
  /** Where it runs, and its two sides. */
  from: number;
  to: number;
  band: readonly [number, number];
  turned?: boolean;
  /** Ends that may stop at the last door, the room beside taking the rest. */
  trim: { from: boolean; to: boolean };
  /** The part that has to stay: where other halls and the stairs meet it. */
  keep: readonly [number, number];
}

export interface RowFrame {
  spines: readonly Spine[];
  /** Halls between them: the entrance, and ways through a row to a wing. */
  links: readonly Rect[];
  /** Rows along a hall, by its index in `spines`. */
  rows: ReadonlyArray<Region & { spine: number }>;
  /** Parts of the house for one big room each, reached at their near side. */
  whole: readonly Region[];
  /** How much of the house is hall, 0 to 1. */
  hall: number;
  /** Whether a room that needs daylight gets none. Rooms in a row change places to avoid it. */
  dark?: (room: LabeledRoom) => boolean;
}

/**
 * The best way found to share the units out over the rows of a house with
 * wings. As `planBand`, for any number of rows running either way.
 */
export function planRows(frame: RowFrame, units: readonly Unit[], under = Infinity): BandPlan | null {
  const size = (r: Region) => (r.to - r.from) * Math.abs(r.far - r.near);
  const total = units.reduce((s, u) => s + unitArea(u), 0);
  const scale = [...frame.rows, ...frame.whole].reduce((s, r) => s + size(r), 0) / total;
  const base = frame.hall * 10;
  if (units.length < frame.rows.length + frame.whole.length || base >= under) return null;
  let best: { cost: number; rows: Unit[][]; whole: Unit[] } | null = null;
  const fill = (k: number, left: readonly Unit[], whole: Unit[], cost: number) => {
    if (cost >= (best?.cost ?? under)) return;
    if (k < frame.whole.length) {
      const r = frame.whole[k];
      const choices = left.filter((u) => !u.nook && !u.strip && u.main.target > 12).map((u) => ({ u, cost: rowCost([pricedIn(r, scale)(u)], r, scale) }));
      for (const c of choices.filter((x) => Number.isFinite(x.cost)).sort((a, b) => a.cost - b.cost).slice(0, 2)) fill(k + 1, left.filter((u) => u !== c.u), [...whole, c.u], cost + c.cost);
      return;
    }
    const shared = settle(left, frame.rows, scale);
    if (shared && cost + shared.cost < (best?.cost ?? under)) best = { cost: cost + shared.cost, rows: shared.rows, whole };
  };
  fill(0, units, [], base);
  if (!best) return null;
  const chosen = best as { cost: number; rows: Unit[][]; whole: Unit[] };
  const rooms: LabeledRoom[] = [];
  frame.whole.forEach((r, i) => rooms.push(...draw(chosen.whole[i], r.from, r.to, r, "from", scale).rooms));
  const ends = frame.spines.map(() => ({ from: { need: [] as number[], last: [] as LabeledRoom[] }, to: { need: [] as number[], last: [] as LabeledRoom[] } }));
  for (const [i, r] of frame.rows.entries()) {
    const spine = frame.spines[r.spine];
    const lay = (row: readonly Unit[]) => {
      const widths = widthsFor(row, r.to - r.from, Math.abs(r.far - r.near))!;
      let at = r.from;
      return row.map((u, k) => {
        const from = at;
        const to = (at = k === row.length - 1 ? r.to : snap(at + widths[k]));
        const inner = (from + to) / 2 >= r.centre ? ("from" as const) : ("to" as const);
        return { ...draw(u, from, to, r, inner, scale), from, to, inner };
      });
    };
    const row = ordered(chosen.rows[i], r);
    let laid = lay(row);
    const dark = (slots: typeof laid) => slots.filter((s) => frame.dark?.(s.rooms[0])).length;
    for (let now = dark(laid); now; ) {
      const swaps = row.flatMap((_, a) => row.slice(a + 1).map((__, k) => [a, a + 1 + k] as const));
      const other = swaps.map(([a, b]) => lay(row.map((u, k) => (k === a ? row[b] : k === b ? row[a] : u)))).find((s) => dark(s) < now);
      if (!other) break;
      laid = other;
      const next = other.map((s) => row.find((u) => u.main.key === s.rooms[0].key)!);
      row.splice(0, row.length, ...next);
      now = dark(laid);
    }
    laid.forEach((made) => {
      const { from: at, to, inner } = made;
      rooms.push(...made.rooms);
      const end = ends[r.spine];
      if (at <= spine.from) {
        end.from.need.push(inner === "to" ? made.door - MIN_FRONTAGE : at);
        if (inner === "to") end.from.last.push(made.rooms[0]);
      }
      if (to >= spine.to) {
        end.to.need.push(inner === "from" ? made.door + MIN_FRONTAGE : to);
        if (inner === "from") end.to.last.push(made.rooms[0]);
      }
    });
  }
  const hall: Rect[] = [];
  frame.spines.forEach((s, i) => {
    let { from, to } = s;
    const [v0, v1] = s.band;
    const place = s.turned ? turn : same;
    const end = ends[i];
    if (s.trim.from && end.from.last.length) {
      const cut = snap(Math.min(...end.from.need, s.keep[0]));
      if (cut - from >= 0.8) {
        end.from.last[end.from.last.length - 1].rects.push(place({ minX: from, maxX: cut, minY: v0, maxY: v1 }));
        from = cut;
      }
    }
    if (s.trim.to && end.to.last.length) {
      const cut = snap(Math.max(...end.to.need, s.keep[1]));
      if (to - cut >= 0.8) {
        end.to.last[end.to.last.length - 1].rects.push(place({ minX: cut, maxX: to, minY: v0, maxY: v1 }));
        to = cut;
      }
    }
    hall.push(place({ minX: from, maxX: to, minY: v0, maxY: v1 }));
  });
  return { cost: chosen.cost, rooms, hall: [...hall, ...frame.links] };
}

/** A plan's rooms and hall as a layout, through the local frame's mapping to the plan. */
export function toLayout(plan: Pick<BandPlan, "rooms" | "hall" | "cost">, id: string, world: (r: Rect) => Rect, hallName = "Hall"): LayoutPlan {
  const hall: LabeledRoom = { key: "hall", kind: "hall", name: hallName, type: "hall", window: "none", rects: plan.hall.map(world) };
  return { id, arrangement: id, cornerDoors: false, rooms: [hall, ...plan.rooms.map((r) => ({ ...r, rects: r.rects.map(world) }))], fringe: [], notes: [], score: plan.cost };
}
