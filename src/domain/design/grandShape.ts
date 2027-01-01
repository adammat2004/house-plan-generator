import { GARAGE_DOOR } from "../exterior/catalog";
import { EPS, roundToPrecision } from "../geometry/numeric";
import { outlineEdges, type EnvelopeSide } from "../geometry/outline";
import { pointInRing, polygonArea, type Ring } from "../geometry/polygons";
import type { Rect } from "../geometry/vector";
import { turn, type BandPlan, type Region, type RowFrame, type Spine } from "./bandPlanner";
import { ROOM_RULES } from "./roomRules";
import type { LabeledRoom } from "./wingLayout";

/**
 * Where the halls of a mansion run when it isn't a rectangle. The house is
 * taken apart into a main block and wings:
 *
 *     ┌──────┐      ┌──────┐
 *     │ wing │      │ wing │      garden
 *     │  ║   │      │   ║  │
 *     ├──╨───┴──────┴───╨──┤
 *     │  ═════ gallery ═══ │
 *     │      │ hall │      │      main block
 *     └──────┴──────┴──────┘      street
 *
 * The entrance hall, the stairs and the gallery are in the main block. Every
 * wing has a hall of its own leading off that gallery, with rooms on both
 * sides or on one, or is a single great room. A wing can have wings too.
 *
 * Frame: the outline on wall centrelines with the street at the bottom.
 */

/** The least outside wall a room needs for its window, and a room with a big one, m. */
const LIT = 1.8;
const LIT_LARGE = 2.9;
/** Street front a garage needs for its door, with something either side, m. */
const CAR = GARAGE_DOOR.single + 0.5;

type Axis = "x" | "y";

const GALLERY = 1.6;
/** The shallowest a row of rooms is, and the shortest piece of one worth having, m. */
const ROW = 3.2;
const PIECE = 2.8;
/** A part standing out less than this only makes the rooms behind it bigger, m. */
const BUMP = 2.8;
/** The deepest a row may be where a part standing out is joined to it, m. */
const DEEPEST = 10.5;
/** More of the house than this outside the main block and its wings, and it's been taken apart badly. */
const LEFTOVER = 0.16;
/** Most ways one main block's surroundings are cut into wings. */
const MOST_SPLITS = 5;
/** Most ways of running the halls through the wings tried for one place of the entrance. */
const MOST_WAYS = 48;

const lo = (r: Rect, a: Axis) => (a === "x" ? r.minX : r.minY);
const hi = (r: Rect, a: Axis) => (a === "x" ? r.maxX : r.maxY);
const other = (a: Axis): Axis => (a === "x" ? "y" : "x");
const rect = (a: Axis, a0: number, a1: number, b0: number, b1: number): Rect => (a === "x" ? { minX: a0, maxX: a1, minY: b0, maxY: b1 } : turn({ minX: a0, maxX: a1, minY: b0, maxY: b1 }));
const areaOf = (r: Rect) => (r.maxX - r.minX) * (r.maxY - r.minY);
const overlap = (a: readonly [number, number], b: readonly [number, number]): [number, number] => [Math.max(a[0], b[0]), Math.min(a[1], b[1])];

interface Wing {
  rect: Rect;
  /** Which block it stands against: 0 is the main one. */
  parent: number;
  side: EnvelopeSide;
  /** The stretch of wall they share. */
  contact: [number, number];
}

/** A house taken apart. */
export interface Blocks {
  main: Rect;
  wings: Wing[];
  /** Small parts left over, given to the rooms beside them. */
  bumps: Rect[];
}

const AXIS: Record<EnvelopeSide, Axis> = { north: "y", south: "y", east: "x", west: "x" };

/** Ways to take the outline apart, the biggest main block first. */
export function blocksOf(ring: Ring, leastDepth: number): Blocks[] {
  const xs = [...new Set(ring.map((p) => p.x))].sort((a, b) => a - b);
  const ys = [...new Set(ring.map((p) => p.y))].sort((a, b) => a - b);
  const [nx, ny] = [xs.length - 1, ys.length - 1];
  const cells = Array.from({ length: nx * ny }, (_, k) => pointInRing(ring, { x: (xs[k % nx] + xs[(k % nx) + 1]) / 2, y: (ys[Math.floor(k / nx)] + ys[Math.floor(k / nx) + 1]) / 2 }));
  /** Every rectangle of free squares that can't be made bigger. */
  const biggest = (free: readonly boolean[]): Rect[] => {
    const whole = (i0: number, i1: number, j0: number, j1: number) => {
      if (i0 < 0 || j0 < 0 || i1 >= nx || j1 >= ny) return false;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (!free[j * nx + i]) return false;
      return true;
    };
    const out: Rect[] = [];
    for (let j0 = 0; j0 < ny; j0++) for (let i0 = 0; i0 < nx; i0++) for (let j1 = j0; j1 < ny; j1++) for (let i1 = i0; i1 < nx; i1++) {
      if (!whole(i0, i1, j0, j1)) break;
      if (whole(i0 - 1, i1, j0, j1) || whole(i0, i1 + 1, j0, j1) || whole(i0, i1, j0 - 1, j1) || whole(i0, i1, j0, j1 + 1)) continue;
      out.push({ minX: xs[i0], maxX: xs[i1 + 1], minY: ys[j0], maxY: ys[j1 + 1] });
    }
    return out.sort((a, b) => areaOf(b) - areaOf(a) || a.minY - b.minY || a.minX - b.minX);
  };
  const without = (free: readonly boolean[], r: Rect) => free.map((f, k) => f && !(xs[k % nx] >= r.minX - EPS && xs[(k % nx) + 1] <= r.maxX + EPS && ys[Math.floor(k / nx)] >= r.minY - EPS && ys[Math.floor(k / nx) + 1] <= r.maxY + EPS));
  const total = polygonArea({ outer: ring, holes: [] });
  const out: Blocks[] = [];
  const mains = biggest(cells).filter((r) => r.maxX - r.minX >= 9 && r.maxY - r.minY >= leastDepth && areaOf(r) >= total * 0.3);
  for (const main of mains.slice(0, 4)) {
    const found: Blocks[] = [];
    const seen = new Set<string>();
    const split = (wings: Wing[], free: readonly boolean[]) => {
      if (found.length >= MOST_SPLITS) return;
      const blocks = [main, ...wings.map((w) => w.rect)];
      const next = biggest(free)
        .flatMap((r) => blocks.flatMap((b, parent) => touching(b, r).map((t) => ({ rect: r, parent, ...t }))))
        .filter((w) => w.contact[1] - w.contact[0] >= 3 && hi(w.rect, AXIS[w.side]) - lo(w.rect, AXIS[w.side]) > BUMP && Math.min(w.rect.maxX - w.rect.minX, w.rect.maxY - w.rect.minY) >= 3)
        .sort((a, b) => areaOf(b.rect) - areaOf(a.rect) || a.parent - b.parent);
      if (next.length) {
        // The same part may stand against two others, or overlap a part cut the other way.
        const [first] = next;
        const rivals = next.filter((w) => w === first || (areaOf(w.rect) > areaOf(first.rect) * 0.5 && !(w.rect.minX >= first.rect.maxX - EPS || w.rect.maxX <= first.rect.minX + EPS || w.rect.minY >= first.rect.maxY - EPS || w.rect.maxY <= first.rect.minY + EPS)));
        for (const w of rivals.slice(0, 3)) split([...wings, w], without(free, w.rect));
        return;
      }
      const bumps: Rect[] = [];
      for (let left = free, rest = biggest(left); rest.length; rest = biggest(left)) {
        bumps.push(rest[0]);
        left = without(left, rest[0]);
      }
      const key = wings.map((w) => `${w.rect.minX},${w.rect.minY},${w.rect.maxX},${w.rect.maxY},${w.parent},${w.side}`).sort().join(";");
      if (seen.has(key) || bumps.reduce((s, r) => s + areaOf(r), 0) > total * LEFTOVER) return;
      seen.add(key);
      found.push({ main, wings, bumps });
    };
    split([], without(cells, main));
    out.push(...found);
  }
  return out;
}

function touching(a: Rect, b: Rect): Array<{ side: EnvelopeSide; contact: [number, number] }> {
  const near = (p: number, q: number) => Math.abs(p - q) < EPS;
  const x = overlap([a.minX, a.maxX], [b.minX, b.maxX]);
  const y = overlap([a.minY, a.maxY], [b.minY, b.maxY]);
  const out: Array<{ side: EnvelopeSide; contact: [number, number] }> = [];
  if (x[1] - x[0] > EPS) {
    if (near(a.maxY, b.minY)) out.push({ side: "north", contact: x });
    if (near(a.minY, b.maxY)) out.push({ side: "south", contact: x });
  }
  if (y[1] - y[0] > EPS) {
    if (near(a.maxX, b.minX)) out.push({ side: "east", contact: y });
    if (near(a.minX, b.maxX)) out.push({ side: "west", contact: y });
  }
  return out;
}

/** A hall and the block it's in. */
interface Run {
  block: Rect;
  axis: Axis;
  band: [number, number];
}

/** One way to run the halls through a house. */
interface Way {
  runs: Array<Run | null>;
  links: Rect[];
  whole: Region[];
  /** Rows made deeper by a part standing out behind them: on which hall's side, from where to where, and out to where. */
  deep: Array<{ run: number; side: 0 | 1; from: number; to: number; far: number }>;
}

/** Places for a hall's near side in a block this wide, leaving rooms on both sides or on one. */
function bands(from: number, to: number, within: readonly [number, number]): number[] {
  const wide = to - from;
  const out: number[] = [];
  if (wide >= 2 * ROW + GALLERY) {
    out.push(from + (wide - GALLERY) / 2);
    if (wide >= 2 * ROW + GALLERY + 1.6) out.push(from + ROW + 0.4, to - ROW - 0.4 - GALLERY);
  }
  if (wide >= ROW + GALLERY && wide < 2 * ROW + GALLERY + 1.6) out.push(from, to - GALLERY);
  return out.map((v) => roundToPrecision(Math.round(v * 10) / 10)).filter((v) => v >= within[0] - EPS && v + GALLERY <= within[1] + EPS);
}

/** Every way to lead the halls on into the wings. `bay` is the entrance hall, which leads through a wing that covers the whole front. */
function waysThrough({ main, wings }: Blocks, gallery: [number, number], bay: [number, number]): Way[] {
  let ways: Way[] = [{ runs: [{ block: main, axis: "x", band: gallery }], links: [rect("x", bay[0], bay[1], main.minY, gallery[0])], whole: [], deep: [] }];
  for (const w of wings) {
    const next: Way[] = [];
    const outward = AXIS[w.side];
    const across = other(outward);
    const away = w.side === "north" || w.side === "east";
    /** Where the wing starts, and its far end. */
    const [base, tip] = away ? [lo(w.rect, outward), hi(w.rect, outward)] : [hi(w.rect, outward), lo(w.rect, outward)];
    for (const way of ways) {
      const parent = way.runs[w.parent];
      if (!parent) continue;
      const add = (run: Run | null, links: Rect[], whole: Region[] = []) => next.push({ runs: [...way.runs, run], links: [...way.links, ...links.filter((l) => areaOf(l) > EPS)], whole: [...way.whole, ...whole], deep: way.deep });
      const between = (at: number, a: number, b: number) => rect(across, at, at + GALLERY, Math.min(a, b), Math.max(a, b));
      const side = w.side === "south" ? ("front" as const) : ("end" as const);
      const great = (at: number): Region => ({ from: lo(w.rect, across), to: hi(w.rect, across), near: base, far: tip, side, centre: at, ...(outward === "x" ? { turned: true } : {}) });
      // Across the wing, with its hall along the wall it shares or down its middle.
      const crossing = (at: number, start: number) => {
        const [a, b] = [lo(w.rect, outward), hi(w.rect, outward)];
        if (hi(w.rect, across) - lo(w.rect, across) < (b - a) * 1.2) return;
        for (const v of bands(a, b, [a, b]).filter((x) => Math.abs(x - (away ? b - GALLERY : a)) > 0.1)) add({ block: w.rect, axis: across, band: [v, v + GALLERY] }, [between(at, start, away ? v : v + GALLERY)]);
      };
      if (parent.axis === across) {
        // Off the long side: through the row between.
        const start = away ? parent.band[1] : parent.band[0];
        const covered = w.parent === 0 && w.side === "south" && bay[0] >= w.contact[0] - EPS && bay[1] <= w.contact[1] + EPS;
        if (covered) {
          // The front door is at the end of this wing.
          add({ block: w.rect, axis: outward, band: bay }, []);
          continue;
        }
        const taken = w.parent === 0 && w.side === "south" ? [bay] : [];
        for (const at of bands(lo(w.rect, across), hi(w.rect, across), w.contact)) {
          if (taken.some(([a, b]) => at < b && at + GALLERY > a)) continue;
          add({ block: w.rect, axis: outward, band: [at, at + GALLERY] }, [between(at, start, base)]);
        }
        const doors = [w.contact[0], w.contact[1] - GALLERY, (w.contact[0] + w.contact[1] - GALLERY) / 2].map((v) => roundToPrecision(Math.round(v * 10) / 10)).filter((at) => at >= w.contact[0] - EPS && at + GALLERY <= w.contact[1] + EPS && !taken.some(([a, b]) => at < b && at + GALLERY > a));
        for (const at of doors) crossing(at, start);
        // Not deep enough for a wing of its own: the rooms along here run on into it.
        const reach = Math.abs(tip - start);
        if (reach >= ROW && reach <= DEEPEST) next.push({ ...way, runs: [...way.runs, null], deep: [...way.deep, { run: w.parent, side: away ? 1 : 0, from: w.contact[0], to: w.contact[1], far: tip }] });
        // One great room, its door by whichever end of it leaves the row behind in useful pieces.
        for (const at of doors) add(null, [between(at, start, base)], [great(at)]);
      } else if (parent.band[0] >= w.contact[0] - EPS && parent.band[1] <= w.contact[1] + EPS) {
        // At the end of the parent's hall, which runs on.
        const at = parent.band[0];
        const sides = [at - lo(w.rect, across), hi(w.rect, across) - at - GALLERY];
        if (sides.every((s) => s < EPS || s >= ROW) && sides.some((s) => s >= ROW)) add({ block: w.rect, axis: outward, band: parent.band }, []);
        crossing(at, base);
        add(null, [], [great(at)]);
      }
    }
    ways = next;
    if (ways.length > MOST_WAYS * 6) ways = ways.filter((_, i) => i % Math.ceil(ways.length / (MOST_WAYS * 6)) === 0);
  }
  return ways;
}

/** A way's rows of rooms; null where a hall leaves a piece of one too small for a room. */
function frameOf(way: Way, blocks: Blocks, bay: [number, number], house: number): RowFrame | null {
  const rows: Array<Region & { spine: number }> = [];
  const spines: Spine[] = [];
  const rects = way.runs.map((r) => r && rect(r.axis, lo(r.block, r.axis), hi(r.block, r.axis), r.band[0], r.band[1]));
  for (const [i, run] of way.runs.entries()) {
    if (!run) continue;
    const { axis, block, band } = run;
    const across = other(axis);
    const [from, to] = [lo(block, axis), hi(block, axis)];
    const meets: number[] = i ? [] : [...bay];
    const wing = blocks.wings[i - 1];
    /** The end of this hall that other halls come from. */
    const start = !wing ? null : wing.side === "north" || wing.side === "east" ? from : to;
    const along = !!wing && AXIS[wing.side] === axis;
    for (const [k, [a, b]] of ([[lo(block, across), band[0]], [band[1], hi(block, across)]] as const).entries()) {
      const deep = way.deep.filter((d) => d.run === i && d.side === k).sort((p, q) => p.from - q.from);
      const flat = b - a < EPS;
      if (flat && !deep.length) continue;
      if (!flat && b - a < ROW - EPS) return null;
      // What's left of the row between the halls that cross it.
      const cuts = way.links.filter((l) => lo(l, across) < b - EPS && hi(l, across) > a + EPS && lo(l, axis) < to - EPS && hi(l, axis) > from + EPS).map((l): [number, number] => [lo(l, axis), hi(l, axis)]);
      let at = from;
      for (const [c, d] of [...cuts.sort((p, q) => p[0] - q[0]), [to, to] as [number, number]]) {
        const edges = [at, ...deep.flatMap((d) => [d.from, d.to]).filter((v) => v > at + EPS && v < c - EPS), c];
        for (const [e, end] of edges.slice(1).entries()) {
          const begin = edges[e];
          const out = deep.find((d) => d.from <= begin + EPS && d.to >= end - EPS);
          if (end - begin < EPS || (flat && !out)) continue;
          if (end - begin < PIECE) return null;
          const side = i === 0 ? (k ? "rear" : "front") : wing?.side === "south" ? "front" : "end";
          rows.push({ from: begin, to: end, near: k ? a : b, far: out ? out.far : k ? b : a, side, centre: i === 0 ? (bay[0] + bay[1]) / 2 : along ? start! : (wing!.contact[0] + wing!.contact[1]) / 2, spine: spines.length, ...(axis === "y" ? { turned: true } : {}) });
        }
        at = Math.max(at, d);
      }
    }
    for (const l of [...way.links, ...rects.filter((r, j): r is Rect => !!r && j !== i)]) {
      const t = overlap([lo(l, axis), hi(l, axis)], [from, to]);
      const s = overlap([lo(l, across), hi(l, across)], band);
      if (t[1] - t[0] >= -EPS && s[1] - s[0] >= -EPS && (t[1] - t[0] > EPS || s[1] - s[0] > EPS)) meets.push(...t);
    }
    // A great room at the end of a hall is reached from it.
    for (const g of way.whole) {
      const r = (g.turned ? turn : (q: Rect) => q)({ minX: g.from, maxX: g.to, minY: Math.min(g.near, g.far), maxY: Math.max(g.near, g.far) });
      for (const t of touching(block, r)) if (AXIS[t.side] === axis) meets.push(t.side === "north" || t.side === "east" ? to : from);
    }
    // The entrance stays open to the street.
    const entrance = !!wing && along && band[1] - band[0] > GALLERY + EPS;
    if (entrance) meets.push(from, to);
    spines.push({ from, to, band, ...(axis === "y" ? { turned: true } : {}), trim: { from: true, to: true }, keep: [Math.min(...meets, ...(meets.length ? [] : [(from + to) / 2])), Math.max(...meets, ...(meets.length ? [] : [(from + to) / 2]))] });
  }
  const hall = [...rects.filter((r): r is Rect => !!r), ...way.links].reduce((s, r) => s + areaOf(r), 0);
  return { spines, links: way.links, rows, whole: way.whole, hall: hall / house };
}

/** Halls for a house taken apart, for one place of the gallery and the entrance, those with the least hall and fewest rows first. */
export function framesFor(blocks: Blocks, gallery: [number, number], bay: [number, number]): RowFrame[] {
  const house = [blocks.main, ...blocks.wings.map((w) => w.rect)].reduce((s, r) => s + areaOf(r), 0);
  return waysThrough(blocks, gallery, bay)
    .flatMap((w) => frameOf(w, blocks, bay, house) ?? [])
    .sort((a, b) => a.hall - b.hall || a.rows.length - b.rows.length)
    .slice(0, MOST_WAYS);
}

/** Where an entrance hall this wide can stand in the main block's front: open to the street, or behind a wing that covers it all. */
export function baysFor({ main, wings }: Blocks, width: number): Array<[number, number]> {
  const covers = wings.filter((w) => w.parent === 0 && w.side === "south").map((w) => w.contact).sort((a, b) => a[0] - b[0]);
  const open: Array<[number, number]> = [];
  let at = main.minX;
  for (const [a, b] of [...covers, [main.maxX, main.maxX] as [number, number]]) {
    if (a - at >= width - EPS) open.push([at, a]);
    at = Math.max(at, b);
  }
  const out: Array<[number, number]> = [];
  const put = (centre: number, [a, b]: readonly [number, number]) => {
    const from = roundToPrecision(Math.round(Math.min(b - width, Math.max(a, centre - width / 2)) * 10) / 10);
    const sides = [from - main.minX, main.maxX - from - width];
    if (sides.every((s) => s < EPS || s >= PIECE + 0.4) && from >= a - EPS && from + width <= b + EPS && !out.some(([o]) => Math.abs(o - from) < 0.8)) out.push([from, roundToPrecision(from + width)]);
  };
  const middle = (main.minX + main.maxX) / 2;
  for (const o of open) {
    put(middle, o);
    put((o[0] + o[1]) / 2, o);
    put(o[0] + (o[1] - o[0]) * 0.36, o);
    put(o[0] + (o[1] - o[0]) * 0.64, o);
    put(o[0], o);
    put(o[1], o);
  }
  // No front of its own to the street, or hardly any: through the wing that has it.
  if (!out.length) for (const c of covers) put((c[0] + c[1]) / 2, c);
  return out.sort((a, b) => Math.abs((a[0] + a[1]) / 2 - middle) - Math.abs((b[0] + b[1]) / 2 - middle)).slice(0, 5);
}

/** The plan with every small leftover part given to the room it stands against. */
export function withBumps(plan: BandPlan, bumps: readonly Rect[]): BandPlan {
  if (!bumps.length) return plan;
  const hall = { rects: [...plan.hall] };
  const rooms = plan.rooms.map((r) => ({ ...r, rects: [...r.rects] }));
  const all = [...rooms, hall];
  for (const b of bumps) {
    // Cut where the rooms behind it meet, along whichever side most of them are on.
    const sides = new Map<EnvelopeSide, Array<{ of: { rects: Rect[] }; contact: [number, number] }>>();
    for (const of of all) for (const r of of.rects) for (const t of touching(b, r)) sides.set(t.side, [...(sides.get(t.side) ?? []), { of, contact: t.contact }]);
    const long = (l: ReadonlyArray<{ contact: [number, number] }>) => l.reduce((s, t) => s + t.contact[1] - t.contact[0], 0);
    const [side, list] = [...sides].sort((p, q) => long(q[1]) - long(p[1]))[0] ?? [];
    if (!side || !list) continue;
    const across = other(AXIS[side]);
    const row = list.sort((p, q) => p.contact[0] - q.contact[0]);
    row.forEach((t, i) => {
      const from = i ? t.contact[0] : lo(b, across);
      const to = i + 1 < row.length ? row[i + 1].contact[0] : hi(b, across);
      t.of.rects.push(rect(across, from, to, lo(b, other(across)), hi(b, other(across))));
    });
  }
  return { ...plan, rooms, hall: hall.rects };
}

/** How many of a plan's rooms and halls lose too much of themselves outside the real, slanting outline to be any use. */
export function cutOff(real: Ring): (plan: BandPlan) => number {
  const STEPS = [0.1, 0.3, 0.5, 0.7, 0.9];
  /** About how much of it is inside, 0 to 1. */
  const inside = (rects: readonly Rect[]) => {
    let [all, in_] = [0, 0];
    for (const r of rects) {
      const points = STEPS.flatMap((a) => STEPS.map((b) => ({ x: r.minX + (r.maxX - r.minX) * a, y: r.minY + (r.maxY - r.minY) * b })));
      all += areaOf(r);
      in_ += (areaOf(r) * points.filter((p) => pointInRing(real, p)).length) / points.length;
    }
    return in_ / all;
  };
  return (plan) => plan.rooms.filter((r) => inside(r.rects) < ((r.target ?? 0) < 12 ? 0.85 : 0.62)).length + plan.hall.filter((h) => inside([h]) < 0.9).length * 2;
}

/** How much of a side of a rectangle is outside wall of this outline. */
function reachIn(ring: Ring): (q: Rect, side: EnvelopeSide) => number {
  const edges = outlineEdges(ring);
  return (q, side) => {
    const [face, across] = [side === "north" || side === "east" ? hi(q, AXIS[side]) : lo(q, AXIS[side]), other(AXIS[side])];
    return edges.filter((e) => e.facing === side && Math.abs(e.line - face) < EPS).reduce((sum, e) => sum + Math.max(0, Math.min(hi(q, across), e.max) - Math.max(lo(q, across), e.min)), 0);
  };
}

/** Whether a garage has no place on the street front for its door. */
export function carlessIn(ring: Ring): (room: LabeledRoom) => boolean {
  const reach = reachIn(ring);
  return (r) => r.type === "garage" && !r.rects.some((q) => reach(q, "south") >= CAR);
}

/** Whether a room people spend time in reaches no outside wall of this outline. */
export function darkIn(ring: Ring): (room: LabeledRoom) => boolean {
  const reach = reachIn(ring);
  return (r) => ROOM_RULES[r.type].habitable && !r.rects.some((q) => (["north", "south", "east", "west"] as const).some((side) => reach(q, side) >= (ROOM_RULES[r.type].window === "large" ? LIT_LARGE : LIT)));
}
