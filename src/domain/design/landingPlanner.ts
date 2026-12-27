import { EPS, roundToPrecision } from "../geometry/numeric";
import { outlineEdges, type EnvelopeSide } from "../geometry/outline";
import { partitionOutline } from "../geometry/partition";
import { ringSignedArea, type Ring } from "../geometry/polygons";
import type { StairPlan } from "../geometry/stairs";
import type { Rect } from "../geometry/vector";
import type { RoomType } from "../plan/types";
import { annexLayouts, doorwaysOn, ROW_REAR, type Annex, type Doorway } from "./annexPlanner";
import { bandOf, UP } from "./bands";
import type { SpaceSpec } from "./program";
import { clearMin, ENSUITE_TARGET, proportionOk, ROOM_KINDS, ROOM_RULES, type RoomKind } from "./roomRules";
import { annexTree, outsideReach } from "./stackPlanner";
import type { LabeledRoom, LayoutPlan } from "./wingLayout";
import { frameOf, type Box, type Placed } from "./zonePlanner";

/**
 * Rooms for a floor whose stairs are already decided: the outline and the
 * place the stairs arrive are given, and a landing is laid round them with
 * bedrooms, bathrooms and a study off it.
 *
 *   ┌───────────┬───────────┬────────┐
 *   │ Bedroom 1 │ Bedroom 2 │ Study  │   a band of rooms
 *   ├───────┬───┴───────────┴────────┤
 *   │ Bath  │ Landing  ▓▓▓stairs▓▓▓  │   the landing, a room at either end if there's space
 *   ├───────┴────┬─────────┬─────────┤
 *   │ Master     │ Ensuite │ Bed 3   │   a band of rooms
 *   └────────────┴─────────┴─────────┘
 *
 * The landing runs along either direction of the house. In a house that
 * isn't a rectangle, the part with the stairs is laid out like this and each
 * wing extends a bedroom beside it or holds rooms of its own. Which rooms,
 * and how many, follows from the floor's size. Pure and deterministic.
 */

export interface LandingOptions {
  doorWidth: number;
  /** The garden side, where the biggest bedroom is quietest. */
  rearSide: EnvelopeSide;
  /** Outside wall thickness, m. */
  externalThickness: number;
  /** The house has a master bedroom already, so the bedrooms here are ordinary ones. */
  hasMaster: boolean;
  /** Bedrooms the house has already. */
  bedrooms: number;
  /** How many bedrooms this floor should have, when someone asked for a number. */
  wanted?: number;
}

const HALF = 0.05;
/** Clear way past the stairs: a door beside them can swing, m. */
const PASSAGE = 1.05;
/** A door swings about this far from its wall, so none open where the stairs are nearer. */
const DOOR_REACH = 1;
/** Shallowest band of rooms, and shortest room at the end of the landing, wall centre to wall centre, m. */
const MIN_BAND = 1.75;
const MIN_END = 1.2;
/** Lengths tried for the room at an end of the landing, m. */
const ENDS = [1.8, 2.4, 3, 3.8];
/** Most rooms in one band: every order is tried. */
const MAX_IN_BAND = 4;
/** Landings filled with rooms, for each way the house divides: the tightest first. */
const MAX_LANDINGS = 28;
/** Programs tried for each landing, those nearest its size first. */
const MAX_PROGRAMS = 5;
/** Layouts returned for each place the stairs could stand. */
const MAX_LAYOUTS = 4;
/** A room with a window needs this much outside wall, m. */
const WINDOW_REACH = 1;
/** How widely a bedroom must open into a wing to take it over, m, and how much bigger the wing may make it. */
const EXTEND_OPENING = 2.4;
const EXTEND_SHARE = 1.2;

const up = (v: number) => roundToPrecision(Math.ceil(v / 0.05 - 1e-9) * 0.05);
const down = (v: number) => roundToPrecision(Math.floor(v / 0.05 + 1e-9) * 0.05);
const area = (b: Box) => (b.u1 - b.u0) * (b.v1 - b.v0);
const rectArea = (r: Rect) => (r.maxX - r.minX) * (r.maxY - r.minY);
const BEDROOMS: ReadonlySet<RoomType> = new Set(["primary_bedroom", "bedroom"]);

const space = (key: string, kind: RoomKind, name: string, scale = 1): SpaceSpec => {
  const { type, target, minSlot } = ROOM_KINDS[kind];
  return { key, type, name, target: target * scale, minWidth: minSlot, zone: "night", window: ROOM_RULES[type].window, ensuite: false };
};
const ensuite = (of: string): SpaceSpec => ({ key: `${of}-ensuite`, type: "ensuite", name: "Ensuite", target: ENSUITE_TARGET, minWidth: 1.6, zone: "night", window: "small", ensuite: false });
const store: SpaceSpec = { key: "store", type: "storage", name: "Store", target: 2.5, minWidth: 0.9, zone: "night", window: "none", ensuite: false };

interface Wanted {
  spaces: SpaceSpec[];
  /** What this set of rooms costs before any is placed. */
  cost: number;
}

/**
 * Sets of rooms that suit a floor with about `size` m² for them, best
 * first, their targets scaled to fill it: bedrooms with a bathroom, more
 * bathrooms and an ensuite as they grow, a study or a family room where one
 * more bedroom would be too many.
 */
function programsFor(size: number, opts: LandingOptions, wings = false): Wanted[] {
  const out: Wanted[] = [];
  for (let beds = 1; beds <= 6; beds++) {
    for (const baths of [0, 1, 2]) {
      for (const suite of [false, true]) {
        for (const extra of ["", "study", "family", "both"]) {
          const study = extra === "study" || extra === "both";
          const family = extra === "family" || extra === "both";
          // One bathroom unless it's a loft room or shared by many; a second only for four bedrooms or more.
          if ((baths === 0 && (beds > 1 || !suite)) || (baths === 2 && beds < 4)) continue;
          const spaces: SpaceSpec[] = [];
          for (let i = 0; i < beds; i++) {
            const main = i === 0;
            spaces.push(space(`bed${i + 1}`, main ? (suite ? "master_with_ensuite" : "master") : "double", "Bedroom"));
            if (main && opts.hasMaster) spaces[spaces.length - 1].type = "bedroom";
          }
          if (suite) spaces.push(ensuite("bed1"));
          for (let i = 0; i < baths; i++) spaces.push(space(`bath${i + 1}`, i ? "extra_bathroom" : "bathroom", "Bathroom"));
          if (study) spaces.push(space("study", "office", "Study"));
          if (family) spaces.push(space("family", "snug", "Family room"));
          const total = spaces.reduce((sum, s) => sum + s.target, 0) * 1.1;
          const scale = size / total;
          if (scale < 0.68 || scale > 2.4) continue;
          const cost =
            Math.abs(Math.log(scale / 1.1)) * 4 +
            Math.max(0, scale - 1.6) * 5 +
            (baths ? 0 : 0.8) +
            (suite ? 0 : beds >= 3 ? 0.6 : 0.2) +
            (study ? 0.2 : 0) +
            (family ? 0.7 : 0) +
            (beds >= 4 && baths < 2 ? 0.4 : 0) +
            (opts.wanted ? (wings ? Math.max(0, beds - opts.wanted) : Math.abs(beds - opts.wanted)) * 4 : Math.max(0, beds + opts.bedrooms - 5) * 0.8 + Math.max(0, beds - 4) * 0.5);
          // Bathrooms grow less than the rooms people live in.
          for (const s of spaces) s.target = roundToPrecision(s.target * (BEDROOMS.has(s.type) || s.type === "office" || s.type === "living" ? scale : Math.min(1.3, Math.max(0.85, scale))));
          out.push({ spaces, cost });
        }
      }
    }
  }
  return out.sort((a, b) => a.cost - b.cost);
}

/** Beside the stairs in a house with wings to hold the bedrooms: a single room, and the rest elsewhere. */
const SMALL: readonly Wanted[] = [[space("bath1", "bathroom", "Bathroom")], [space("study", "office", "Study")]].map((spaces) => ({ spaces, cost: 0 }));

interface Landing {
  box: Box;
  /** How much of the main part it leaves for rooms, m². */
  rooms: number;
}

/** Landings round the stairs: how near each side of them it comes, and how far it runs either way. */
function landingsFor(W: number, V: number, body: readonly Box[], arrival: Box, t: number): Landing[] {
  const all = [...body, arrival];
  const u0 = Math.min(...all.map((b) => b.u0));
  const u1 = Math.max(...all.map((b) => b.u1));
  const v0 = Math.min(...all.map((b) => b.v0));
  const v1 = Math.max(...all.map((b) => b.v1));
  // Across: up against the stairs, or a way past them; all the way to the outside wall where no room fits beyond.
  const sides = (near: number, least: number): number[] => {
    const tight = down(near - HALF);
    const past = down(near - PASSAGE);
    const out = [tight, past].filter((x) => x >= least - EPS);
    if (tight < least - EPS || near <= t / 2 + EPS || past < least - EPS) out.push(0);
    return [...new Set(out)];
  };
  // Along: to the end of the house, tight, or leaving a room of a useful length.
  const ends = (near: number): number[] => {
    const tight = down(near - HALF);
    return [...new Set([0, ...(tight >= MIN_END - EPS ? [tight] : []), ...ENDS.filter((x) => x < tight - 0.3)])];
  };
  const out: Landing[] = [];
  for (const a0 of ends(u0)) for (const b of ends(W - u1)) for (const c of sides(v0, MIN_BAND)) for (const d of sides(V - v1, MIN_BAND)) {
    const box: Box = { u0: a0, u1: roundToPrecision(W - b), v0: c, v1: roundToPrecision(V - d) };
    out.push({ box, rooms: W * V - area(box) });
  }
  return out.sort((x, y) => area(x.box) - area(y.box));
}

/** Free stretches of one long side of the landing, where doors can open clear of the stairs. */
function contactsOn(landing: Box, body: readonly Box[], line: number): Array<[number, number]> {
  let pieces: Array<[number, number]> = [[landing.u0, landing.u1]];
  for (const b of body) {
    const gap = line <= b.v0 + EPS ? b.v0 - line : line - b.v1;
    if (gap >= DOOR_REACH) continue;
    pieces = pieces.flatMap(([x0, x1]): Array<[number, number]> => (b.u1 + HALF <= x0 || b.u0 - HALF >= x1 ? [[x0, x1]] : [[x0, Math.min(x1, b.u0 - HALF)], [Math.max(x0, b.u1 + HALF), x1]]));
  }
  return pieces.filter(([a, b]) => b - a > EPS);
}

/** Whether a room at an end of the landing can have a door onto it, clear of the stairs. */
function endOpens(landing: Box, body: readonly Box[], line: number, door: number): boolean {
  let pieces: Array<[number, number]> = [[landing.v0, landing.v1]];
  for (const b of body) {
    const gap = line <= b.u0 + EPS ? b.u0 - line : line - b.u1;
    if (gap >= DOOR_REACH) continue;
    pieces = pieces.flatMap(([x0, x1]): Array<[number, number]> => (b.v1 + HALF <= x0 || b.v0 - HALF >= x1 ? [[x0, x1]] : [[x0, Math.min(x1, b.v0 - HALF)], [Math.max(x0, b.v1 + HALF), x1]]));
  }
  return pieces.some(([a, b]) => b - a >= door + 0.3 - EPS);
}

const END_ROOMS: ReadonlySet<RoomType> = new Set(["bathroom", "bedroom", "office", "ensuite"]);

/** A room across the end of the landing, if it's a sensible shape for one. */
function endRoom(s: SpaceSpec, box: Box, via: string): Placed | null {
  const [w, d] = [box.u1 - box.u0, box.v1 - box.v0];
  if (Math.min(w, d) - 0.2 < ROOM_RULES[s.type].minWidth - EPS || !proportionOk(s.type, w, d)) return null;
  if (Math.max(w, d) < clearMin(s.type, Math.min(w, d)) - 0.06) return null;
  return { key: s.key, kind: s.type === "ensuite" ? "ensuite" : s.type === "storage" ? "storage" : "room", name: s.name, type: s.type, target: s.target, window: s.window, box, via, ...(s.type === "ensuite" ? { of: via } : {}) };
}

const missOf = (s: SpaceSpec, box: Box) => Math.abs(area(box) - s.target) / Math.max(s.target, 2);

const splitCache = new Map<string, number[]>();

/** Ways to share rooms between the bands either side of the landing: bit i set puts room i on the low side. */
function splitsOf(rooms: readonly SpaceSpec[], low: boolean, high: boolean): number[] {
  const key = `${low}${high}${rooms.map((s) => s.key).join()}`;
  const hit = splitCache.get(key);
  if (hit) return hit;
  const seen = new Set<string>();
  const out: number[] = [];
  for (let mask = 0; mask < 1 << rooms.length; mask++) {
    const lows = rooms.filter((_, i) => mask & (1 << i));
    const highs = rooms.length - lows.length;
    if (low !== lows.length > 0 || high !== highs > 0 || lows.length > MAX_IN_BAND || highs > MAX_IN_BAND) continue;
    // Bedrooms of one size are the same either way round.
    const alike = lows.map((s) => (/^bed[^1]/.test(s.key) ? "b" : s.key)).sort().join();
    if (seen.has(alike)) continue;
    seen.add(alike);
    out.push(mask);
  }
  splitCache.set(key, out);
  return out;
}

interface MainLayout {
  hall: Box;
  rooms: Placed[];
  score: number;
  tag: string;
}

/** The main part of the floor: the landing, a band of rooms either side of it and rooms at its ends. */
function mainLayouts(W: number, V: number, body: readonly Box[], arrival: Box, opts: LandingOptions, wings: boolean, floor: number, limit: number): MainLayout[] {
  const door = opts.doorWidth;
  const keep = wings ? 12 : MAX_LAYOUTS;
  // The best so far, in order; nothing that can't beat the last of them (or `limit`) is worth placing.
  const out: MainLayout[] = [];
  const bound = () => (out.length < keep ? limit : Math.min(limit, out[out.length - 1].score));
  const cache = new Map<string, ReturnType<typeof bandOf>>();
  const band = (list: SpaceSpec[], depth: [number, number], contacts: Array<[number, number]>) => {
    const key = `${depth}|${contacts.join(";")}|${list.map((s) => `${s.key}${s.type[0]}${Math.round(s.target * 10)}`).join()}`;
    if (!cache.has(key)) cache.set(key, bandOf(list, [0, W], depth, contacts, false, UP, door));
    return cache.get(key)!;
  };
  const insert = (layout: MainLayout) => {
    if (layout.score >= bound()) return;
    out.push(layout);
    out.sort((x, y) => x.score - y.score || x.tag.localeCompare(y.tag));
    if (out.length > keep) out.pop();
  };
  const tries: Array<{ from: number; run: () => void }> = [];
  for (const [li, { box: hall, rooms: size }] of landingsFor(W, V, body, arrival, opts.externalThickness).slice(0, MAX_LANDINGS).entries()) {
    const hasLow = hall.v0 > EPS;
    const hasHigh = hall.v1 < V - EPS;
    const ends = [
      ...(hall.u0 > EPS ? [{ box: { u0: 0, u1: hall.u0, v0: hall.v0, v1: hall.v1 }, line: hall.u0 }] : []),
      ...(hall.u1 < W - EPS ? [{ box: { u0: hall.u1, u1: W, v0: hall.v0, v1: hall.v1 }, line: hall.u1 }] : []),
    ];
    const share = (area(hall) / floor) * 25;
    if (!hasLow && !hasHigh && !ends.length) {
      // Nothing but the landing, with every room in the wings.
      if (wings) tries.push({ from: share, run: () => insert({ hall, rooms: [], score: share, tag: `${li}.all` }) });
      continue;
    }
    if (ends.some((e) => !endOpens(hall, body, e.line, door))) continue;
    const low = contactsOn(hall, body, hall.v0);
    const high = contactsOn(hall, body, hall.v1);
    for (const [pi, program] of [...programsFor(size, opts, wings).slice(0, MAX_PROGRAMS), ...(wings ? SMALL : [])].entries()) tries.push({ from: share + program.cost, run: () => {
      const kinds = [...new Map(program.spaces.filter((s) => END_ROOMS.has(s.type)).map((s) => [`${s.type}${s.target}`, s])).values(), store];
      const choices: Array<Array<SpaceSpec>> = !ends.length ? [[]] : ends.length === 1 ? kinds.map((k) => [k]) : kinds.flatMap((a) => kinds.filter((b) => b !== a).map((b) => [a, b]));
      for (const taken of choices) {
        // The rooms at the ends come first: they're quick to rule out.
        const least = share + program.cost + ends.reduce((sum, e, i) => sum + (taken[i] === store ? 0.3 + area(e.box) / 6 : missOf(taken[i], e.box)), 0);
        if (least >= bound() || ends.some((e, i) => !endRoom(taken[i], e.box, "hall"))) continue;
        const rest = program.spaces.filter((s) => !taken.includes(s));
        const total = rest.reduce((sum, s) => sum + s.target, 0);
        const most = Math.max(2, ...rest.map((s) => s.target));
        const [lowArea, highArea] = [W * hall.v0, W * (V - hall.v1)];
        for (const mask of splitsOf(rest, hasLow, hasHigh)) {
          // However a band is divided, its rooms miss their sizes by at least what the band as a whole does.
          let lowTotal = 0;
          for (let i = 0; i < rest.length; i++) if (mask & (1 << i)) lowTotal += rest[i].target;
          if (least + (Math.abs(lowArea - lowTotal) + Math.abs(highArea - (total - lowTotal))) / most >= bound()) continue;
          const lows = rest.filter((_, i) => mask & (1 << i));
          const highs = rest.filter((_, i) => !(mask & (1 << i)));
          const a = band(lows, [0, hall.v0], low);
          if (!a || least + a.score >= bound()) continue;
          const b = band(highs, [hall.v1, V], high);
          if (!b || least + a.score + b.score >= bound()) continue;
          const rooms = [...a.rooms, ...b.rooms];
          let score = least + a.score + b.score;
          let ok = true;
          for (const [i, e] of ends.entries()) {
            let via = "hall";
            if (taken[i].type === "ensuite") {
              // Off its own bedroom, in a band beside it.
              const bedroom = rooms.find((r) => taken[i].key === `${r.key}-ensuite`);
              if (!bedroom || Math.min(bedroom.box.u1, e.box.u1) - Math.max(bedroom.box.u0, e.box.u0) < door + 0.3 - EPS) ok = false;
              else via = bedroom.key;
            }
            const placed = ok ? endRoom(taken[i], e.box, via) : null;
            if (!placed) {
              ok = false;
              break;
            }
            rooms.push({ ...placed, ...(taken[i] === store ? { key: `store${i}` } : {}) });
          }
          if (!ok) continue;
          const main = rooms.find((r) => r.key === "bed1");
          if (main && rooms.some((r) => r.type === "bedroom" && r !== main && area(r.box) > area(main.box) + 0.2)) score += 1.5;
          insert({ hall, rooms, score, tag: `${li}.${pi}.${taken.map((s) => s.key).join("-")}.${mask}` });
        }
      }
    } });
  }
  // The most promising first, so the rest can be passed over.
  tries.sort((a, b) => a.from - b.from);
  for (const t of tries) {
    if (t.from >= bound()) break;
    t.run();
  }
  return out;
}

/** The landing carried on into a wing, wall centre to wall centre, m. */
const CORRIDOR = 1.2;
/** Smallest wing worth carrying it into, m². */
const CORRIDOR_WING = 20;

/** A wing with the landing carried on along it and rooms on one side or both, where it meets the landing; the best, or null. */
function corridorWing(i: number, annex: Annex, doorways: readonly Doorway[], opts: LandingOptions): { hall: Rect; rooms: Placed[]; world: (b: Box) => Rect; score: number } | null {
  const row = frameOf(annex.rect, ROW_REAR[annex.side]);
  const across = annex.side === "north" || annex.side === "south";
  const line = { north: annex.rect.maxY, south: annex.rect.minY, east: annex.rect.maxX, west: annex.rect.minX }[annex.side];
  let best: { hall: Rect; rooms: Placed[]; world: (b: Box) => Rect; score: number } | null = null;
  for (const d of doorways) {
    if (d.from !== "hall" || d.hi - d.lo < CORRIDOR - EPS) continue;
    const [a, b] = [d.lo, d.hi].map((x) => row.local(across ? { x, y: line } : { x: line, y: x }).v).sort((x, y) => x - y);
    for (const c of new Set([a, roundToPrecision(b - CORRIDOR), roundToPrecision((row.V - CORRIDOR) / 2)])) {
      const hall: Box = { u0: 0, u1: row.W, v0: roundToPrecision(c), v1: roundToPrecision(c + CORRIDOR) };
      if (hall.v0 < a - EPS || hall.v1 > b + EPS) continue;
      const [hasLow, hasHigh] = [hall.v0 > EPS, hall.v1 < row.V - EPS];
      const size = row.W * (row.V - CORRIDOR);
      for (const program of programsFor(size, { ...opts, hasMaster: true, wanted: undefined }).slice(0, MAX_PROGRAMS)) {
        const list = program.spaces.map((s) => ({ ...s, key: `wing${i}${s.key}` }));
        const most = Math.max(2, ...list.map((s) => s.target));
        for (const mask of splitsOf(list, hasLow, hasHigh)) {
          const lowTotal = list.reduce((sum, s, k) => sum + (mask & (1 << k) ? s.target : 0), 0);
          const total = list.reduce((sum, s) => sum + s.target, 0);
          if (best && program.cost + (Math.abs(row.W * hall.v0 - lowTotal) + Math.abs(row.W * (row.V - hall.v1) - (total - lowTotal))) / most >= best.score) continue;
          const low = bandOf(list.filter((_, k) => mask & (1 << k)), [0, row.W], [0, hall.v0], [[0, row.W]], false, UP, opts.doorWidth);
          if (!low || (best && program.cost + low.score >= best.score)) continue;
          const high = bandOf(list.filter((_, k) => !(mask & (1 << k))), [0, row.W], [hall.v1, row.V], [[0, row.W]], false, UP, opts.doorWidth);
          if (!high) continue;
          const score = low.score + high.score + program.cost;
          if (!best || score < best.score) best = { hall: row.world(hall), rooms: [...low.rooms, ...high.rooms], world: row.world, score };
        }
      }
    }
  }
  return best;
}

const labelled = (p: Placed, world: (b: Box) => Rect): LabeledRoom => ({
  key: p.key,
  kind: p.kind,
  name: p.name,
  type: p.type,
  ...(p.target !== undefined && p.kind !== "storage" ? { target: p.target } : {}),
  window: p.window,
  rects: [world(p.box)],
  ...(p.via !== "hall" || p.kind === "ensuite" ? { via: p.via } : {}),
  ...(p.of ? { of: p.of } : {}),
});

/** Rooms for a wing off the landing, biggest sets last. */
function wingPrograms(i: number, size: number): SpaceSpec[][] {
  const fill = (list: SpaceSpec[]) => {
    const scale = Math.max(0.7, size / (list.reduce((sum, s) => sum + s.target, 0) * 1.1));
    return list.map((s) => ({ ...s, target: roundToPrecision(s.target * (BEDROOMS.has(s.type) || s.type === "office" ? scale : Math.min(1.3, scale))) }));
  };
  const bed = (k: number, kind: RoomKind = "double") => space(`wing${i}bed${k}`, kind, "Bedroom");
  const sets: SpaceSpec[][] = [];
  if (size < 16) sets.push([space(`wing${i}study`, "office", "Study")]);
  if (size > 9) sets.push([bed(1)]);
  if (size > 15) sets.push([bed(1), ensuite(`wing${i}bed1`)], [bed(1), space(`wing${i}bath`, "bathroom", "Bathroom")]);
  if (size > 20) sets.push([bed(1), bed(2)]);
  if (size > 28) sets.push([bed(1), bed(2), space(`wing${i}bath`, "bathroom", "Bathroom")], [bed(1), ensuite(`wing${i}bed1`), bed(2)]);
  return sets.map(fill);
}

/** The wings beside the main part, each extending a bedroom it meets or holding rooms of its own; null if one can be neither. */
function withWings(rooms: LabeledRoom[], annexes: readonly Annex[], stairs: readonly Rect[], opts: LandingOptions): { rooms: LabeledRoom[]; score: number } | null {
  let score = 0;
  const extended = new Set<string>();
  for (const [i, annex] of annexes.entries()) {
    const size = rectArea(annex.rect);
    const doorways = doorwaysOn(annex, rooms, stairs);
    let best: { rooms: LabeledRoom[]; score: number } | null = null;
    for (const list of wingPrograms(i, size)) {
      const layout = annexLayouts(annex, list, doorways, UP, { doorWidth: opts.doorWidth })[0];
      const cost = layout ? layout.score + 0.2 + (list.length === 1 && size > 24 ? (size - 24) / 6 : 0) : 0;
      if (layout && (!best || cost < best.score)) best = { rooms: [...rooms, ...layout.rooms.map((r) => ({ ...r, gardenDoor: undefined }))], score: cost };
    }
    const corridor = size >= CORRIDOR_WING ? corridorWing(i, annex, doorways, opts) : null;
    if (corridor && (!best || corridor.score < best.score)) {
      best = { rooms: [...rooms.map((r) => (r.kind === "hall" ? { ...r, rects: [...r.rects, corridor.hall] } : r)), ...corridor.rooms.map((p) => labelled(p, corridor.world))], score: corridor.score };
    }
    for (const d of doorways) {
      if (d.from === "hall" || !BEDROOMS.has(d.from.type) || d.hi - d.lo < EXTEND_OPENING - EPS) continue;
      const key = d.from.key;
      const room = rooms.find((r) => r.key === key);
      if (!room?.target || extended.has(key)) continue;
      const cost = 0.6 + (size / (room.target * EXTEND_SHARE)) * 1.2;
      if (size > room.target * EXTEND_SHARE || (best && cost >= best.score)) continue;
      best = { rooms: rooms.map((r) => (r === room ? { ...r, rects: [...r.rects, annex.rect], target: undefined } : r)), score: cost };
      extended.add(key);
    }
    if (!best) return null;
    rooms = best.rooms;
    score += best.score;
  }
  return { rooms, score };
}

const sizeOf = (r: LabeledRoom) => r.rects.reduce((sum, q) => sum + rectArea(q), 0);
/** What the rooms of a floor with wings cost as a set: the wings are filled one at a time, so nothing before this weighs them together. */
function balance(rooms: readonly LabeledRoom[], opts: LandingOptions): number {
  const count = (type: RoomType) => rooms.filter((r) => r.type === type).length;
  const beds = rooms.filter((r) => BEDROOMS.has(r.type));
  const baths = count("bathroom");
  return (
    (beds.length ? 0 : 3) +
    (baths || (beds.length === 1 && count("ensuite")) ? 0 : 5) +
    Math.max(0, baths - 1 - Math.floor(beds.length / 4)) * 1.5 +
    Math.max(0, count("office") - 1) * 1.5 +
    (opts.wanted ? 0 : Math.max(0, beds.length + opts.bedrooms - 5) * 0.8) +
    beds.reduce((sum, r) => sum + Math.max(0, sizeOf(r) - 26) / 6, 0)
  );
}
const SIDES: readonly EnvelopeSide[] = ["north", "south", "east", "west"];

/** A part of the house this long or more may be cut beside the stairs, m, leaving pieces at least this long. */
const LONG_CORE = 9;
const MIN_PIECE = 3;

/**
 * A long part of the house cut across just beside the stairs, on one side or
 * both, so the landing can run on into the rest of it along either wall.
 */
function cutAround(cores: readonly Rect[], at: number, stairs: Rect): Rect[][] {
  const c = cores[at];
  const wide = c.maxX - c.minX >= c.maxY - c.minY;
  const [lo, hi, s0, s1] = wide ? [c.minX, c.maxX, stairs.minX, stairs.maxX] : [c.minY, c.maxY, stairs.minY, stairs.maxY];
  if (hi - lo < LONG_CORE) return [];
  const [a, b] = [down(s0 - HALF), up(s1 + HALF)];
  const [low, high] = [a - lo >= MIN_PIECE, hi - b >= MIN_PIECE];
  const piece = (from: number, to: number): Rect => (wide ? { ...c, minX: from, maxX: to } : { ...c, minY: from, maxY: to });
  const cut = (l: boolean, h: boolean): Rect[] => [...cores.slice(0, at), piece(l ? a : lo, h ? b : hi), ...cores.slice(at + 1), ...(l ? [piece(lo, a)] : []), ...(h ? [piece(b, hi)] : [])];
  return [...(low ? [cut(true, false)] : []), ...(high ? [cut(false, true)] : []), ...(low && high ? [cut(true, true)] : [])];
}

/** Layouts for a floor with this outline (its wall centrelines) round stairs that arrive here, best first; only those scoring under `limit`. With `cut`, a long house is divided beside the stairs (`cutAround`) instead. */
export function planLanding(ring: Ring, stairs: Pick<StairPlan, "footprint" | "arrival">, opts: LandingOptions, limit = Infinity, cut = false): LayoutPlan[] {
  const edges = outlineEdges(ring);
  const out: LayoutPlan[] = [];
  const holds = (r: Rect, q: Rect) => q.minX >= r.minX - EPS && q.maxX <= r.maxX + EPS && q.minY >= r.minY - EPS && q.maxY <= r.maxY + EPS;
  const floor = Math.abs(ringSignedArea(ring));
  const box = [...stairs.footprint, stairs.arrival].reduce((a, b) => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }));
  const divided = partitionOutline(ring).flatMap((partition, i) => {
    const at = partition.cores.findIndex((c) => holds(c, box));
    return at < 0 ? [] : cut ? cutAround(partition.cores, at, box).map((cores, k) => ({ tag: `${i}${"abc"[k]}`, partition: { ...partition, cores } })) : [{ tag: `${i}`, partition }];
  });
  for (const { tag: pi, partition } of divided) {
    const ci = partition.cores.findIndex((c) => [...stairs.footprint, stairs.arrival].every((r) => holds(c, r)));
    const core = partition.cores[ci];
    const annexes = core && annexTree(partition.cores, ci);
    if (!annexes) continue;
    // The landing along the house, or across it.
    for (const along of [opts.rearSide, ({ north: "east", south: "west", east: "north", west: "south" } as const)[opts.rearSide]]) {
      const frame = frameOf(core, along);
      const local = (r: Rect): Box => {
        const p = frame.local({ x: r.minX, y: r.minY });
        const q = frame.local({ x: r.maxX, y: r.maxY });
        return { u0: Math.min(p.u, q.u), u1: Math.max(p.u, q.u), v0: Math.min(p.v, q.v), v1: Math.max(p.v, q.v) };
      };
      for (const main of mainLayouts(frame.W, frame.V, stairs.footprint.map(local), local(stairs.arrival), opts, annexes.length > 0, floor, limit)) {
        const placed = main.rooms.map((p) => labelled(p, frame.world));
        const hall: LabeledRoom = { key: "hall", kind: "hall", name: "Landing", type: "hall", window: "none", rects: [frame.world(main.hall)] };
        const filled = withWings([hall, ...placed], annexes, stairs.footprint, opts);
        if (!filled) continue;
        const reach = (r: LabeledRoom, sides = SIDES) => r.rects.reduce((sum, q) => sum + sides.reduce((s, side) => s + outsideReach(q, side, edges), 0), 0);
        if (filled.rooms.some((r) => ROOM_RULES[r.type].habitable && reach(r) < WINDOW_REACH - EPS)) continue;
        const beds = filled.rooms.filter((r) => BEDROOMS.has(r.type));
        const biggest = [...beds].sort((a, b) => Math.round((sizeOf(b) - sizeOf(a)) * 10) || Number(b.key === "bed1") - Number(a.key === "bed1"))[0];
        // The master is whichever came out biggest.
        const rooms = opts.hasMaster ? filled.rooms : filled.rooms.map((r) => (beds.includes(r) ? { ...r, type: r === biggest ? ("primary_bedroom" as const) : ("bedroom" as const) } : r));
        const short = opts.wanted && annexes.length ? Math.abs(beds.length - opts.wanted) * 4 : 0;
        const quiet = biggest && reach(biggest, [opts.rearSide]) < WINDOW_REACH ? 0.4 : 0;
        out.push({ id: `landing-${pi}${along[0]}.${main.tag}`, arrangement: "landing", cornerDoors: true, rooms, fringe: partition.fringe, notes: [], score: main.score + filled.score + quiet + short + (annexes.length ? balance(rooms, opts) : 0) });
      }
    }
  }
  return out.sort((a, b) => a.score - b.score || a.id.localeCompare(b.id)).slice(0, MAX_LAYOUTS);
}
