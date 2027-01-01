import { BASEMENT_PICKS, pickedBedrooms, pickedSuites, ROOM_PICK_SPECS, type RoomPick, type RoomPicks } from "../brief/rooms";
import { ROOM_SIZE_FACTOR, roomSizeOf, type HouseBrief } from "../brief/schema";
import { applyCommand } from "../commands/apply";
import { createPlanDocument } from "../commands/factory";
import { validateDocument } from "../commands/validate";
import { furnishPlan } from "../furniture/furnish";
import { analyzeEnvelope, type EnvelopeInfo, type EnvelopeSide } from "../geometry/envelope";
import { roundToPrecision } from "../geometry/numeric";
import { axisToOutside, normalizeRing } from "../geometry/outline";
import { presetOutline } from "../geometry/outlinePresets";
import { polygonArea, type Ring } from "../geometry/polygons";
import { steppedRings } from "../geometry/stepped";
import { risersFor, stairPlan } from "../geometry/stairs";
import { rectFromPoints, type Rect } from "../geometry/vector";
import { DEFAULT_HOUSE, DOOR_PRESET, LIMITS, STAIR_PRESET } from "../plan/defaults";
import { levelView, spliceLevel } from "../plan/levels";
import type { FurnitureRotation, Level, PlanDocument, Staircase } from "../plan/types";
import { fitToSite } from "../site/fit";
import { attachGarages } from "./attachedGarage";
import { viewOf } from "./basement";
import { planBand, planRows, toLayout, unitArea, type BandFrame, type BandPlan, type BandRoom, type Unit } from "./bandPlanner";
import { shapeOf, type PlotLimits, type ShapeFamily } from "./footprint";
import { baysFor, blocksOf, carlessIn, cutOff, darkIn, framesFor, withBumps } from "./grandShape";
import { assessHouseSense } from "./houseSense";
import { emitLayout } from "./layoutEmitter";
import { DRESSING_TARGET } from "./roomRules";
import type { PlanCandidate, PlanningRequest, PlanningResult } from "./planner";
import { pickRoomName } from "./program";
import { repeats } from "./select/pick";
import { hardCount } from "./sense";

/**
 * Mansions: houses with more or grander rooms than the everyday planners
 * place. Every floor is laid out in bands (`bandPlanner`) round one entrance
 * hall and gallery, with the stairs in the hall on every floor, so a house
 * can have three floors, a suite with a dressing room and ensuite for every
 * bedroom, and an open plan as big as a small house. Sized from the rooms,
 * as a rectangle or with wings (`grandShape`), or in whatever outline
 * someone drew.
 */

export const isGrandLayout = (arrangement: string | undefined): boolean => !!arrangement?.startsWith("grand-");
export const GRAND_TITLE = "Grand hall and gallery";

/** What the rooms of a large house come to, m². */
const AREA: Record<RoomPick, number> = {
  master_bedroom: 28,
  double_bedroom: 19,
  single_bedroom: 13,
  ensuite: 6.5,
  dressing_room: DRESSING_TARGET,
  family_bathroom: 8.5,
  wc: 2.6,
  open_plan: 82,
  kitchen: 26,
  kitchen_dining: 44,
  living_room: 36,
  dining_room: 24,
  office: 15,
  utility: 8,
  pantry: 5,
  library: 22,
  playroom: 20,
  gym: 28,
  pool: 72,
  spa: 15,
  cinema: 28,
  games_room: 34,
  wine_cellar: 10,
  garage: 21,
  double_garage: 38,
};

/** Hall, gallery and walls on top of the rooms. */
const GROSS = 1.24;
/** From this much house on, a brief is laid out as a mansion. */
export const GRAND_AREA = 340;

const picksOf = (brief: HouseBrief): RoomPicks => brief.rooms ?? {};

/** The rooms a brief wants above ground, the leisure rooms aside when they go in the basement. */
export function aboveGround(brief: HouseBrief): RoomPicks {
  const picks = { ...picksOf(brief) };
  if (brief.basement) for (const id of BASEMENT_PICKS) delete picks[id];
  return picks;
}

/** Whether a brief asks for more than the everyday planners lay out: three floors, a suite for several bedrooms, a pool, or simply a lot of rooms. */
export function isGrand(brief: HouseBrief): boolean {
  if (brief.storeys === 3) return true;
  if (!brief.rooms) return brief.bedrooms > 6;
  const p = aboveGround(brief);
  const n = (id: RoomPick) => p[id] ?? 0;
  if (n("ensuite") > 1 || n("dressing_room") || n("pool")) return true;
  if (n("master_bedroom") + n("double_bedroom") + n("single_bedroom") > 6) return true;
  return grandArea(p) > GRAND_AREA;
}

/** Garages aside: they don't make a house grand. */
const grandArea = (p: RoomPicks) => Object.entries(p).reduce((sum, [id, n]) => sum + (/garage/.test(id) ? 0 : AREA[id as RoomPick]) * n, 0);

interface Floor {
  units: Unit[];
}

interface Programme {
  floors: Floor[];
  notes: string[];
}

/** Fewer rooms than this downstairs leave an outline of many arms with an empty one. */
const FEW_DOWN = 9;

const area = (units: readonly Unit[]) => units.reduce((s, u) => s + unitArea(u), 0);

/** The brief's rooms as units, floor by floor. `apart` keeps the utility and pantry off the kitchen, which leaves it free to take a whole end of the house. `guestsDown` is the most guest suites the ground floor may take. */
function programme(brief: HouseBrief, storeys: 1 | 2 | 3, apart: boolean, guestsDown = 1): Programme {
  const p = aboveGround(brief);
  const n = (id: RoomPick) => p[id] ?? 0;
  const notes: string[] = [];
  const size = { living: ROOM_SIZE_FACTOR[roomSizeOf(brief, "living")], kitchen: ROOM_SIZE_FACTOR[roomSizeOf(brief, "kitchen")] * (brief.preferences.includes("large_kitchen") ? 1.2 : 1), bedrooms: ROOM_SIZE_FACTOR[roomSizeOf(brief, "bedrooms")] };
  const room = (pick: keyof typeof AREA, i: number, type: BandRoom["type"], scale = 1, extra: Partial<BandRoom> = {}): BandRoom => ({ key: `${pick}${i}`, type, name: pickRoomName(pick, i, p), target: AREA[pick] * scale, ...extra });
  const unit = (main: BandRoom, minWidth: number, minDepth: number, rank: number, more: Partial<Unit> = {}): Unit => ({ main, minWidth, minDepth, rank, ...more });

  const ground: Unit[] = [];
  const kitchens: Unit[] = [];
  if (n("open_plan")) kitchens.push(unit(room("open_plan", 1, "kitchen_dining", (size.living + size.kitchen) / 2, { gardenDoor: true }), 6.5, 4.6, 0.1, { side: "rear", end: 6, firm: 0.7 }));
  if (n("kitchen_dining")) kitchens.push(unit(room("kitchen_dining", 1, "kitchen_dining", size.kitchen, { gardenDoor: true, links: ["living_room1"] }), 5, 4, 0.3, { side: "rear", end: 5 }));
  if (n("kitchen")) kitchens.push(unit(room("kitchen", 1, "kitchen", size.kitchen, { links: ["dining_room1"] }), 3.6, 3.4, 0.5, { side: "rear" }));
  ground.push(...kitchens);
  if (n("dining_room")) ground.push(unit(room("dining_room", 1, "dining"), 3.6, 3.4, 0.4, n("kitchen") && !n("open_plan") ? { beside: "kitchen1" } : {}));
  for (let i = 1; i <= n("living_room"); i++) ground.push(unit(room("living_room", i, "living", (i === 1 ? 1 : 0.7) * size.living, { gardenDoor: true }), 4, 3.8, 0.2, { end: 4.6, firm: 0.8 }));
  if (n("pool")) ground.push(unit(room("pool", 1, "pool", 1, { gardenDoor: true }), 8, 4.8, 1, { end: 5, firm: 0.7 }));
  // Built onto a house sized from its rooms; in one someone drew, a room like any other.
  for (const [pick, width] of [["garage", 3.3], ["double_garage", 5.8]] as const) if (n(pick)) ground.push(unit(room(pick, 1, "garage"), width, 5.2, 1, { side: "front" }));
  const service = [n("pantry") ? room("pantry", 1, "pantry") : null, n("utility") ? room("utility", 1, "utility") : null] as const;
  const [pantry, utility] = service;
  const kitchen = kitchens[0];
  /** A room off the gallery, out of the corner of one that has the space; false where none does. */
  const tuck = (floor: readonly Unit[], small: BandRoom, hosts: RegExp): boolean => {
    const host = floor.filter((u) => !u.nook && !u.strip && !u.end && hosts.test(u.main.type) && u.main.target > small.target * 1.6).sort((a, b) => unitArea(b) - unitArea(a))[0];
    if (host) host.nook = { room: small, into: "gallery" };
    return !!host;
  };
  if (kitchen && !apart && utility && !pantry) kitchen.nook = { room: utility, into: "gallery" };
  else if (kitchen && !apart && pantry) kitchen.strip = { far: pantry, ...(utility ? { near: utility, nearOff: "gallery" as const } : {}) };
  else {
    if (utility && !pantry && tuck(ground, utility, /dining|living/)) void 0;
    else if (utility) ground.push(unit(utility, 1.9, 2, 0.8, { firm: 0.5, ...(pantry ? { nook: { room: pantry, into: "gallery" as const }, minWidth: 1.6 } : {}) }));
    else if (pantry) ground.push(unit(pantry, 1.6, 2, 0.8, { firm: 0.4 }));
  }

  /** Rooms at home on any floor. */
  const either: Unit[] = [];
  for (let i = 1; i <= n("office"); i++) either.push(unit(room("office", i, "office"), 2.7, 2.8, 0.3, { firm: 0.8 }));
  if (n("library")) either.push(unit(room("library", 1, "library"), 3.2, 3, 0.3, { firm: 0.8 }));
  if (n("playroom")) either.push(unit(room("playroom", 1, "playroom"), 3.2, 3, 0.5, { firm: 0.8 }));
  if (n("games_room")) either.push(unit(room("games_room", 1, "games"), 4.3, 4, 0.6, { firm: 0.8, end: 4.4 }));
  if (n("gym")) either.push(unit(room("gym", 1, "gym"), 3.4, 3.2, 0.8, { firm: 0.8 }));
  if (n("cinema")) either.push(unit(room("cinema", 1, "cinema"), 3.8, 3.8, 0.8));
  if (n("spa")) either.push(unit(room("spa", 1, "spa"), 2.6, 2.8, 0.9));
  if (n("wine_cellar")) ground.push(unit(room("wine_cellar", 1, "wine_cellar"), 1.9, 2.4, 0.7, { firm: 0.5 }));

  const suites = pickedSuites(p);
  const ensuites = Math.min(n("ensuite"), suites);
  const dressings = Math.min(n("dressing_room"), suites);
  const beds: Unit[] = [];
  const bed = (pick: "master_bedroom" | "double_bedroom" | "single_bedroom", i: number, at: number) => {
    const main = room(pick, i, pick === "master_bedroom" ? "primary_bedroom" : "bedroom", size.bedrooms);
    const master = pick === "master_bedroom";
    const u = unit(main, master ? 3.9 : pick === "double_bedroom" ? 3.1 : 2.6, 3, master ? 1 : 0.6, master ? { side: "rear" } : {});
    const bath = at < ensuites ? { ...room("ensuite", at + 1, "ensuite", master ? 1.4 : 1), name: pickRoomName("ensuite", at + 1, p) } : null;
    const dress = at < dressings ? room("dressing_room", at + 1, "dressing", master ? 1.25 : 1) : null;
    if (dress) u.strip = { near: dress, ...(bath ? { far: bath } : {}) };
    else if (bath) u.nook = { room: bath, into: "room" };
    beds.push(u);
  };
  for (let i = 1; i <= n("master_bedroom"); i++) bed("master_bedroom", i, i - 1);
  for (let i = 1; i <= n("double_bedroom"); i++) bed("double_bedroom", i, n("master_bedroom") ? n("master_bedroom") + i - 1 : Infinity);
  for (let i = 1; i <= n("single_bedroom"); i++) bed("single_bedroom", i, Infinity);
  const baths: Unit[] = [];
  for (let i = 1; i <= n("family_bathroom"); i++) baths.push(unit(room("family_bathroom", i, "bathroom"), 1.9, 2.4, 0.2, { firm: 0.5 }));

  const floors: Floor[] = Array.from({ length: storeys }, () => ({ units: [] }));
  floors[0].units.push(...ground);
  if (storeys === 1) floors[0].units.push(...beds, ...baths, ...either);
  else {
    const least = (from: number) => floors.slice(from).reduce((a, b) => (area(b.units) < area(a.units) ? b : a));
    // The master's floor is the first; the rest spread evenly over the floors with bedrooms.
    beds.forEach((b, i) => (i === 0 ? floors[1] : least(1)).units.push(b));
    // A bedroom without an ensuite needs a bathroom on its floor.
    for (const b of baths) {
      const without = floors.slice(1).filter((f) => f.units.some((u) => /bedroom/.test(u.main.type) && !u.nook && !u.strip?.far) && !f.units.some((u) => u.main.type === "bathroom"));
      const floor = without[0] ?? least(1);
      if (!apart || !tuck(floor.units, b.main, /^bedroom/)) floor.units.push(b);
    }
    for (const u of [...either].sort((a, b) => unitArea(b) - unitArea(a))) least(0).units.push(u);
    // Far more bedrooms than living space: a guest suite goes downstairs.
    const moved: string[] = [];
    while (moved.length < guestsDown) {
      const upstairs = floors.slice(1).reduce((a, b) => (area(b.units) > area(a.units) ? b : a));
      const from = guestsDown > 1 ? upstairs : floors[1];
      const guests = from.units.filter((u) => u.main.type === "bedroom");
      const few = guestsDown > 1 && floors[0].units.length < FEW_DOWN;
      if ((area(floors[0].units) * 1.35 >= area(from.units) && !few) || guests.length < 2) break;
      const guest = guests[guests.length - 1];
      from.units.splice(from.units.indexOf(guest), 1);
      floors[0].units.push({ ...guest, rank: 0.7 });
      moved.push(guest.main.name);
    }
    if (moved.length) notes.push(moved.length > 1 ? `${moved.slice(0, -1).join(", ")} and ${moved[moved.length - 1]} are on the ground floor, as guest rooms.` : `${moved[0]} is on the ground floor, as a guest room.`);
  }
  // WCs out of the corners of rooms off the hall, the first downstairs: one is added if none was asked for.
  const wcs = Math.max(storeys > 1 ? 1 : 0, n("wc"));
  if (storeys > 1 && !n("wc")) notes.push("A WC is added downstairs, as houses with bedrooms upstairs usually have one.");
  for (let i = 1; i <= wcs; i++) {
    const wc: BandRoom = { key: `wc${i}`, type: "wc", name: pickRoomName("wc", i, p), target: AREA.wc };
    const floor = floors[Math.min(i - 1, storeys - 1)];
    const host = floor.units.filter((u) => !u.nook && !u.strip && !u.end && !/bathroom|pantry|utility|wine|spa/.test(u.main.type)).sort((a, b) => a.rank - b.rank || unitArea(b) - unitArea(a))[0] ?? floor.units.filter((u) => !u.nook && !u.strip && u.main.type === "living")[0];
    if (host) host.nook = { room: wc, into: "gallery" };
    else floor.units.push(unit(wc, 1.3, 1.6, 0.1, { firm: 0.3 }));
  }
  if (brief.targetArea) {
    // Toward the size asked for, as far as rooms stay sensible.
    const now = floors.reduce((s, f) => s + area(f.units), 0) * GROSS;
    const k = Math.min(1.7, Math.max(0.72, brief.targetArea / now));
    for (const f of floors) for (const u of f.units) for (const r of [u.main, u.nook?.room, u.strip?.far, u.strip?.near]) if (r) r.target *= k;
    notes.push(Math.abs(brief.targetArea / now / k - 1) < 0.03 ? `Rooms are sized to make a house of about ${Math.round(brief.targetArea)} m².` : `These rooms make a house of about ${Math.round((now * 0.72) / 10) * 10} to ${Math.round((now * 1.7) / 10) * 10} m², so ${Math.round(brief.targetArea)} m² can't be reached.`);
  }
  return { floors, notes };
}

const GALLERY = 1.6;
const STAIR_WIDTH = 1.1;
/** Fronts no longer than this many times their depth. */
const MAX_ASPECT = 2.7;

/** How much worse than the best of its size an arrangement can be and still be offered. */
const NEAR = 2.5;

interface Option {
  width: number;
  depth: number;
  frame: BandFrame;
  /** Which side of the hall the stairs stand against. */
  stairs: "left" | "right";
  floors: BandPlan[];
  cost: number;
  notes: string[];
  id: string;
  apart: boolean;
  /** The outline on wall centrelines, street at the bottom, when it isn't a rectangle. */
  ring?: Ring;
  family?: ShapeFamily;
  key?: string;
}

/** Sizes on wall centrelines to try for floors of about these areas. */
function sizesFor(floorArea: number, plot: PlotLimits | undefined, thickness: number): Array<{ width: number; depth: number }> {
  const out: Array<{ width: number; depth: number }> = [];
  const [maxW, maxD] = [(plot?.maxWidth ?? Infinity) - thickness, (plot?.maxDepth ?? Infinity) - thickness];
  for (const depth of [10.7, 11.7, 12.7, 13.7, 14.7, 16.2, 17.7, 19.2]) {
    if (depth > maxD) continue;
    const width = roundToPrecision(Math.round((floorArea / depth) * 2) / 2 - 0.3);
    if (width > maxW || width < depth * 0.75 || width > depth * MAX_ASPECT) continue;
    out.push({ width, depth });
  }
  return out;
}

function optionsIn(width: number, depth: number, prog: Programme, run: number, storeys: number, apart: boolean, bar: number): Option[] {
  const out: Option[] = [];
  const bayWidth = Math.min(3.8, Math.max(3.1, roundToPrecision(Math.round(width * 0.17 * 10) / 10)));
  const leastFront = storeys > 1 ? run + STAIR_PRESET.approach + 0.3 : 3.6;
  // Only what comes near the best found in this size is looked at closely.
  let best = bar - NEAR;
  const carless = carlessIn([{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: depth }, { x: 0, y: depth }]);
  const smallest = Math.max(3.4, ...prog.floors.map((f) => Math.min(...f.units.map((u) => u.minDepth))));
  for (const front of [4.4, 5, 5.6, 6.2, 6.8, 7.6]) {
    if (front < leastFront || depth - front - GALLERY < smallest || front > depth * 0.58) continue;
    for (const at of [0.5, 0.36, 0.64]) {
      const from = roundToPrecision(Math.round((width * at - bayWidth / 2) * 10) / 10);
      const frame: BandFrame = { width, depth, gallery: [front, roundToPrecision(front + GALLERY)], bay: { from, to: roundToPrecision(from + bayWidth), start: 0 } };
      const floors: BandPlan[] = [];
      let cost = at === 0.5 ? 0 : 0.6;
      for (const f of prog.floors) {
        const [plan] = planBand(frame, f.units, { under: (best + NEAR) * storeys - cost });
        if (!plan) break;
        floors.push(plan);
        // Every room bigger or smaller than it should be, alike, isn't in the plan's own cost.
        const scale = Math.log((width * depth) / (area(f.units) * GROSS));
        cost += plan.cost + plan.rooms.filter(carless).length * CARLESS + scale * scale * (scale < 0 ? 40 : 14);
      }
      if (floors.length < prog.floors.length) continue;
      best = Math.min(best, cost / storeys);
      out.push({ width, depth, frame, stairs: at > 0.5 ? "right" : "left", floors, cost: cost / floors.length, notes: prog.notes, apart, id: `grand-${storeys}.${apart ? "a" : "s"}${front}.${at}` });
    }
  }
  return out;
}

/** A house with wings to plan in, seen with the street at the bottom. */
interface Shape {
  ring: Ring;
  family?: ShapeFamily;
  /** Identifies it across requests. */
  key: string;
  /** The real outline, where its walls slant and `ring` is a stepped stand-in. */
  real?: Ring;
}

/** Outlines of a family to try for floors of about this area. */
function shapesFor(family: ShapeFamily, floorArea: number, plot: PlotLimits | undefined, thickness: number): Shape[] {
  const out: Shape[] = [];
  const arms = family === "U" ? 2 : 1;
  for (const main of [9.7, 10.7, 12.2, 13.7]) for (const wing of family === "U" ? [4.8, 6, 6.8, 9.4] : [5.4, 6.4, 7.4, 9.6, 10.8]) for (const run of [4.4, 5.2, 6.5, 8.5, 11]) {
    const width = roundToPrecision(Math.round(((floorArea - arms * wing * run) / main) * 2) / 2);
    const depth = main + run;
    const beside = width - arms * wing;
    // The wing stands out as one, and the main block is no slab.
    if (beside < (family === "L" ? 6 : family === "T" ? 9 : 5.5) || width > main * 2.9 || width < main * 0.95) continue;
    if (width > (plot?.maxWidth ?? Infinity) - thickness || depth > (plot?.maxDepth ?? Infinity) - thickness || Math.max(width, depth) > LIMITS.maxHouseSize - thickness) continue;
    const params = { width, depth, front: main, wing };
    out.push({ ring: presetOutline(family, params), family, key: `${family}${width}x${main}+${wing}x${run}` });
  }
  return out;
}

const boundsOf = (ring: Ring): Rect => rectFromPoints([...ring]);

/** The best arrangement of a house with wings for each place of its entrance, in one of its outlines. */
function optionsInShape({ ring, family, key, real }: Shape, prog: Programme, run: number, storeys: number, apart: boolean, bar: number): Option[] {
  const out: Option[] = [];
  const box = boundsOf(ring);
  const dark = darkIn(ring);
  const carless = carlessIn(ring);
  const cut = real && cutOff(real);
  const house = polygonArea({ outer: ring, holes: [] });
  const scales = prog.floors.reduce((sum, f) => {
    const scale = Math.log(house / (area(f.units) * GROSS));
    return sum + scale * scale * (scale < 0 ? 40 : 14);
  }, 0);
  const leastFront = storeys > 1 ? run + STAIR_PRESET.approach + 0.3 : 3.6;
  let best = bar - NEAR;
  for (const [b, blocks] of blocksOf(ring, Math.max(4.4, leastFront) + GALLERY + 3.4).entries()) {
    const { main } = blocks;
    const width = main.maxX - main.minX;
    const depth = main.maxY - main.minY;
    const bayWidth = Math.min(3.8, Math.max(3.1, roundToPrecision(Math.round(width * 0.17 * 10) / 10)));
    for (const front of [4.4, 5.2, 6, 7]) {
      if (front < leastFront || depth - front - GALLERY < 3.4 || front > depth * 0.58) continue;
      for (const [from, to] of baysFor(blocks, bayWidth)) {
        const gallery: [number, number] = [roundToPrecision(main.minY + front), roundToPrecision(main.minY + front + GALLERY)];
        const frames = framesFor(blocks, gallery, [from, to]);
        const floors: BandPlan[] = [];
        let cost = scales;
        for (const f of prog.floors) {
          let least: BandPlan | null = null;
          for (const frame of frames) {
            const made = planRows({ ...frame, dark }, f.units, Math.min(least?.cost ?? Infinity, (best + NEAR) * storeys - cost));
            if (!made) continue;
            const plan = withBumps(made, blocks.bumps);
            const total = plan.cost + plan.rooms.filter(dark).length * DARK + plan.rooms.filter(carless).length * CARLESS + (cut ? cut(plan) * CUT : 0);
            if (total < Math.min(least?.cost ?? Infinity, (best + NEAR) * storeys - cost)) least = { ...plan, cost: total };
          }
          if (!least) break;
          floors.push(least);
          cost += least.cost;
        }
        if (floors.length < prog.floors.length) continue;
        best = Math.min(best, cost / storeys);
        const centre = (from + to) / 2;
        out.push({ width: roundToPrecision(box.maxX - box.minX), depth: roundToPrecision(box.maxY - box.minY), frame: { width: box.maxX - box.minX, depth: box.maxY - box.minY, gallery, bay: { from, to, start: 0 } }, // On the side away from the middle, but not against the wall of the house.
          stairs: (centre > (main.minX + main.maxX) / 2 + 0.1 && to < main.maxX - 0.1) || from < main.minX + 0.1 ? "right" : "left", floors, cost: cost / storeys, notes: prog.notes, apart, id: `grand-${storeys}.${apart ? "a" : "s"}${front}.w${b}.${from}`, ring, ...(family ? { family } : {}), key });
      }
    }
  }
  return out;
}

/** What a room in the dark costs an arrangement. */
const DARK = 9;
/** And a garage no car can get into. */
const CARLESS = 7;
/** And one that loses a good part of itself to a slanting wall. */
const CUT = 8;

const VIEW: Record<EnvelopeSide, { axis: "x" | "y"; flip: boolean }> = { north: { axis: "x", flip: false }, south: { axis: "x", flip: true }, east: { axis: "y", flip: false }, west: { axis: "y", flip: true } };

function build(shell: PlanDocument, option: Option, storeys: number, prefix: string, risers: number, light: boolean): PlanDocument | null {
  const env = analyzeEnvelope(shell.levels[0]);
  if (!env.ok) return null;
  const rear = (shell.levels[0].rearWallId && env.info.sideOfWall[shell.levels[0].rearWallId]) || "north";
  const view = viewOf(env.info.axisRect, VIEW[rear]);
  const bay = option.frame.bay!;
  const top = option.frame.gallery[0];
  const run = (risers - 1) * STAIR_PRESET.going;
  // Against the wall of the hall, up towards the gallery.
  const side = option.stairs === "left" ? bay.from + 0.06 : bay.to - 0.06 - STAIR_WIDTH;
  const flight = view.world({ minX: side, maxX: side + STAIR_WIDTH, minY: top - run, maxY: top });
  const landing = view.world({ minX: side, maxX: side + STAIR_WIDTH, minY: top, maxY: top + STAIR_PRESET.approach });
  const foot = view.world({ minX: side + STAIR_WIDTH / 2, maxX: side + STAIR_WIDTH / 2, minY: top - run, maxY: top - run });
  const base = { shape: "straight" as const, foot: { x: foot.minX, y: foot.minY }, width: STAIR_WIDTH, going: STAIR_PRESET.going };
  const near = (a: Rect, b: Rect) => Math.abs(a.minX - b.minX) + Math.abs(a.minY - b.minY) + Math.abs(a.maxX - b.maxX) + Math.abs(a.maxY - b.maxY) < 0.02;
  const rotation = ([0, 90, 180, 270] as FurnitureRotation[]).find((r) => near(stairPlan({ ...base, rotation: r, id: "", fromLevelId: "", toLevelId: "" }, risers).arrival, landing));
  if (storeys > 1 && rotation === undefined) return null;
  const emit = { hallWidth: GALLERY, doorWidth: DOOR_PRESET.width, naturalLight: light, glazed: true, ...(storeys > 1 ? { doorAvoid: [flight] } : {}) };
  let doc: PlanDocument = shell;
  for (let i = 0; i < storeys; i++) {
    if (i) {
      const added = applyCommand(doc, { type: "addLevel", idPrefix: `${prefix}-l${i}` });
      if (!added.ok) return null;
      doc = added.document;
    }
    const levelId = doc.levels[i].id;
    const layout = toLayout(option.floors[i], option.id, view.world, i ? "Landing" : "Entrance Hall");
    const wayIn = { x: (landing.minX + landing.maxX) / 2, y: (landing.minY + landing.maxY) / 2 };
    const made = emitLayout({ ...levelView(doc, levelId), staircases: undefined }, layout, { ...emit, prefix: `${prefix}-f${i}`, ...(i ? { upper: true, wayIn } : {}) });
    if (!made.ok) return null;
    doc = i || doc.levels.length > 1 ? spliceLevel(doc, levelId, made.document) : made.document;
  }
  if (storeys > 1) {
    // One flight over another, all the way up.
    const staircase: Staircase = { ...base, rotation: rotation!, id: `${prefix}-stairs`, fromLevelId: doc.levels[0].id, toLevelId: doc.levels[storeys - 1].id };
    const climbed = applyCommand(doc, { type: "addStairs", staircase });
    if (!climbed.ok) return null;
    doc = climbed.document;
  }
  return validateDocument(doc).length ? null : doc;
}

const senseOf = (document: PlanDocument) => {
  const sense = assessHouseSense(document);
  return sense.score - sense.findings.length * 8;
};

const WORDS = ["", "one-storey", "two-storey", "three-storey"];

/** Rooms a house with space to spare gains, most useful first: downstairs, and on a floor of bedrooms. */
const SPARE: readonly RoomPick[] = ["utility", "living_room", "office", "pantry", "dining_room", "library", "games_room", "gym", "cinema", "playroom", "living_room", "office", "spa", "wine_cellar"];
const SPARE_UP: readonly RoomPick[] = ["double_bedroom", "office", "library", "double_bedroom", "gym", "playroom", "double_bedroom", "cinema", "games_room", "double_bedroom", "double_bedroom", "office", "double_bedroom"];
/** And the rooms it can best do without, first to go first. */
const SPAREABLE: readonly RoomPick[] = ["wine_cellar", "spa", "playroom", "pantry", "cinema", "games_room", "gym", "dressing_room", "library", "office", "dining_room", "utility", "pool"];
/** How much bigger and smaller than usual rooms can all be before there should be more or fewer of them. */
const ROOMY = 1.4;
const TIGHT = 0.8;

/** The most guest suites downstairs in an outline with more arms than its living rooms fill. */
const GUESTS_DOWN = 4;

/** The brief with rooms added or left out until they suit a house of this size, and notes that say which; null when it's far too small for them. */
function fitRooms(brief: HouseBrief, floor: number, storeys: 1 | 2 | 3, below: readonly string[], fuller: boolean): { brief: HouseBrief; notes: string[] } | null {
  const rooms: RoomPicks = { ...picksOf(brief) };
  const added: RoomPick[] = [];
  const gone: RoomPick[] = [];
  const n = (id: RoomPick) => rooms[id] ?? 0;
  for (let step = 0; step < 40; step++) {
    const space = programme({ ...brief, rooms, targetArea: undefined }, storeys, false, fuller ? GUESTS_DOWN : 1).floors.map((f) => floor / (area(f.units) * GROSS || 1));
    const [most, least] = [Math.max(...space), Math.min(...space)];
    const overall = space.length / space.reduce((s, r) => s + 1 / r, 0);
    if (overall < TIGHT || (least < TIGHT * 0.9 && !added.length)) {
      const drop = SPAREABLE.find((id) => n(id));
      if (!drop) return overall < 0.68 ? null : { brief: { ...brief, rooms, targetArea: undefined }, notes: told(added, gone) };
      rooms[drop] = n(drop) - 1;
      gone.push(drop);
      continue;
    }
    if (most <= ROOMY) break;
    const open = n("open_plan") > 0;
    const suits = (id: RoomPick, i: number, list: readonly RoomPick[]) => {
      if (gone.includes(id) || below.includes(id) || n(id) >= ROOM_PICK_SPECS[id].max) return false;
      // A room listed twice can be added twice.
      if (added.filter((a) => a === id).length >= list.slice(0, i + 1).filter((a) => a === id).length) return false;
      if (id === "dining_room" && (open || n("kitchen_dining"))) return false;
      if (id === "pantry" && !(open || n("kitchen") || n("kitchen_dining"))) return false;
      return id === "double_bedroom" || id === "office" || id === "living_room" || !n(id);
    };
    // The emptiest floor; in a fuller house, the next where there's nothing left to put on it.
    const empty = (fuller ? space : space.map((s) => (s === most ? s : 0))).map((s, i) => ({ s, i })).filter(({ s }) => s > ROOMY).sort((a, b) => b.s - a.s);
    const add = empty.map(({ i }) => (i ? SPARE_UP : SPARE).find(suits)).find(Boolean);
    if (!add) break;
    rooms[add] = n(add) + 1;
    added.push(add);
    if (add === "double_bedroom" && n("master_bedroom") && n("ensuite") < ROOM_PICK_SPECS.ensuite.max) rooms.ensuite = Math.min(pickedSuites(rooms), n("ensuite") + 1);
  }
  return { brief: { ...brief, rooms, targetArea: undefined }, notes: told(added, gone) };
}

function told(added: readonly RoomPick[], gone: readonly RoomPick[]): string[] {
  const list = (ids: readonly RoomPick[]) => {
    const names = [...new Set(ids)].map((id) => {
      const [k, label] = [ids.filter((x) => x === id).length, ROOM_PICK_SPECS[id].label.toLowerCase().replace(/^separate /, "")];
      return k > 1 ? `${k} ${label}s` : `${/^[aeio]/.test(label) ? "an" : "a"} ${label}`;
    });
    return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  };
  return [...(gone.length ? [`There wasn't space for ${list(gone)} in this outline.`] : []), ...(added.length ? [`Your outline has space to spare, so ${list(added)} ${added.length > 1 ? "were" : "was"} added.`] : [])];
}

/** From this much floor on, a drawn house is big enough to be laid out as a mansion whatever it's asked to hold, m². */
const GRAND_HOUSE = 420;

/** Whether a house someone drew is laid out as a mansion: for its rooms, or for its size. */
export const isGrandHouse = (brief: HouseBrief, floor: number): boolean => isGrand(brief) || (!!brief.rooms && floor * (brief.storeys ?? 1) >= GRAND_HOUSE && pickedBedrooms(brief.rooms) > 1);

/** The first of each list, then the second of each, and so on. */
const inTurn = <T,>(lists: readonly T[][]): T[] => Array.from({ length: Math.max(0, ...lists.map((l) => l.length)) }, (_, i) => lists.flatMap((l) => (i < l.length ? [l[i]] : []))).flat();

/** A drawn outline seen with the street at the bottom; one with slanted walls as a few stepped stand-ins. */
function outlineShapes(info: EnvelopeInfo, level: Level): Shape[] {
  const view = viewOf(info.axisRect, VIEW[(level.rearWallId && info.sideOfWall[level.rearWallId]) || "north"]);
  const seen = (ring: Ring) => normalizeRing(ring.map((p) => view.local({ minX: p.x, maxX: p.x, minY: p.y, maxY: p.y })).map((q) => ({ x: roundToPrecision(q.minX), y: roundToPrecision(q.minY) })));
  return steppedRings(info.axisRing).map((ring, i) => ({ ring: seen(ring), key: `outline${i}`, ...(info.angled ? { real: seen(info.axisRing) } : {}) }));
}

/** Mansion layouts for the request, best first: in the outline someone drew, or sized from the rooms. */
export function planGrandLayouts(request: PlanningRequest): PlanningResult {
  const sound = (r: PlanningResult) => r.candidates.some((c) => !hardCount(assessHouseSense(c.document).findings));
  const first = layOut(request, false);
  const level = request.source.levels[0];
  const env = level && analyzeEnvelope(level);
  if (sound(first) || !request.fill || !env?.ok || env.info.isRectangle) return first;
  // An outline of many arms needs more rooms on every floor than its size alone says.
  const second = layOut(request, true);
  return sound(second) || !first.candidates.length ? second : first;
}

function layOut(request: PlanningRequest, fuller: boolean): PlanningResult {
  const intent = request.intent as Extract<PlanningRequest["intent"], { action: "generate_layouts" }>;
  const none = (message: string): PlanningResult => ({ candidates: [], issues: [{ code: "does-not-fit", message, ...(intent.footprint === "auto" ? {} : { tooSmall: true }) }] });
  const source = request.source.levels[0];
  const env = analyzeEnvelope(source);
  const auto = intent.footprint === "auto";
  if (!auto && !env.ok) return none("These rooms don't fit this house.");
  const storeys = (intent.brief.storeys ?? 1) as 1 | 2 | 3;
  // A house someone drew is as big as it is: rooms are added or left out until they suit it.
  const fitted = request.fill && env.ok && !auto ? fitRooms(intent.brief, polygonArea({ outer: env.info.axisRing, holes: [] }), storeys, request.basement ?? [], fuller) : { brief: intent.brief, notes: [] };
  if (!fitted) return none("These rooms don't fit this house.");
  const { brief } = fitted;
  const thickness = env.ok ? env.info.externalThickness : DEFAULT_HOUSE.externalThickness;
  // Big rooms want a higher ceiling than the usual one, unless someone chose the height.
  const wallHeight = auto ? Math.max(source?.defaultWallHeight ?? 0, 2.7) : source.defaultWallHeight;
  const risers = risersFor(wallHeight + DEFAULT_HOUSE.floorThickness);
  const run = (risers - 1) * STAIR_PRESET.going;
  const excluded = new Set(intent.exclude ?? []);
  const options: Option[] = [];
  const programmes: Array<{ prog: Programme; apart: boolean; sizes: Array<{ width: number; depth: number }>; shapes: Shape[] }> = [];
  const asked = (["L", "T", "U"] as const).find((f) => f === brief.houseShape);
  const families: readonly ShapeFamily[] = !auto ? [] : asked ? [asked] : brief.houseShape === "any" ? ["L", "T", "U"] : [];
  const drawn = !auto && env.ok && !env.info.isRectangle ? outlineShapes(env.info, source) : [];
  for (const apart of [false, true]) {
    const prog = programme(brief, storeys, apart, fuller ? GUESTS_DOWN : 1);
    if (prog.floors.some((f) => f.units.length < 2)) continue;
    const areas = prog.floors.map((f) => area(f.units) * GROSS);
    const floorArea = (areas.reduce((a, b) => a + b, 0) / storeys) * 0.5 + Math.max(...areas) * 0.5;
    const sizes = auto
      ? sizesFor(floorArea, intent.plot, thickness)
      : env.ok && env.info.isRectangle ? [["north", "south"].includes((source.rearWallId && env.info.sideOfWall[source.rearWallId]) || "north") ? { width: env.info.axisRect.maxX - env.info.axisRect.minX, depth: env.info.axisRect.maxY - env.info.axisRect.minY } : { width: env.info.axisRect.maxY - env.info.axisRect.minY, depth: env.info.axisRect.maxX - env.info.axisRect.minX }] : [];
    programmes.push({ prog, apart, sizes, shapes: [...families.flatMap((f) => shapesFor(f, floorArea, intent.plot, thickness)), ...drawn] });
  }
  // Houses with wings, and then rectangles, unless a shape was asked for and found.
  for (const bar of [12, Infinity]) {
    if (!options.length) for (const { prog, apart, shapes } of programmes) for (const shape of shapes) options.push(...optionsInShape(shape, prog, run, storeys, apart, bar));
  }
  const winged = options.splice(0).sort((a, b) => a.cost - b.cost);
  // Good arrangements first; poor ones are only looked for when there are none.
  for (const bar of winged.length && (asked || !auto) ? [] : [7, Infinity]) {
    if (!options.length) for (const { prog, apart, sizes } of programmes) for (const { width, depth } of sizes) options.push(...optionsIn(width, depth, prog, run, storeys, apart, bar));
  }
  options.sort((a, b) => a.cost - b.cost);
  // With any shape to choose from, one of each in turn.
  if (winged.length) options.splice(0, options.length, ...inTurn([options, ...(families.length ? families.map((f) => winged.filter((o) => o.family === f)) : [winged])]));
  const wanted = intent.count > 1 ? Math.min(8, intent.count + 4) : 3;
  const candidates: Array<PlanCandidate & { cost: number; family?: ShapeFamily }> = [];
  // A few of each size at most, so what's offered differs in more than where a wall stands.
  const taken = new Map<string, number>();
  const done = new Set<Option>();
  let tries = 0;
  /** How many have no serious fault: only those are offered, so there should be enough of them. */
  let clean = 0;
  // One of each size, and more only where sizes run out.
  for (const [pass, most, option] of [auto ? 1 : drawn.length ? wanted : 3, 2, ...(auto ? [wanted] : [])].flatMap((m, k) => options.map((o) => [k, m, o] as const))) {
    if ((candidates.length >= (pass ? intent.count : wanted) && clean >= intent.count) || tries >= (drawn.length > 1 ? 48 : 24)) break;
    const size = option.key ?? `${option.width}x${option.depth}`;
    const variant = `${option.id}@${size}`;
    if ((taken.get(size) ?? 0) >= most || done.has(option) || excluded.has(variant) || excluded.has(option.id)) continue;
    tries++;
    done.add(option);
    const prefix = `${request.idPrefix}-g${tries}`;
    let shell: PlanDocument;
    const [w, d] = [roundToPrecision(option.width + thickness), roundToPrecision(option.depth + thickness)];
    if (auto) {
      const outline = option.ring && axisToOutside(option.ring, thickness).map((p) => ({ x: roundToPrecision(p.x + thickness / 2), y: roundToPrecision(p.y + thickness / 2) }));
      shell = createPlanDocument({ id: `${prefix}-plan`, name: request.source.name, ...(outline ? { outline } : { width: w, depth: d }), externalThickness: thickness, wallHeight, idPrefix: `${prefix}-s` });
      const made = analyzeEnvelope(shell.levels[0]);
      if (made.ok) {
        const rear = applyCommand(shell, { type: "setRearWall", wallId: made.info.sides.north });
        if (rear.ok) shell = rear.document;
      }
    } else shell = { ...bareShell(request.source, prefix), id: `${prefix}-plan` };
    const document = build(shell, option, storeys, prefix, risers, brief.preferences.includes("maximize_natural_light"));
    if (!document || repeats(document, candidates.map((c) => c.document))) continue;
    taken.set(size, (taken.get(size) ?? 0) + 1);
    if (!hardCount(assessHouseSense(document).findings)) clean++;
    const total = Math.round((option.ring ? polygonArea({ outer: option.ring, holes: [] }) : option.width * option.depth) * storeys);
    const wings = option.ring ? " Each wing has its own hall off the gallery." : "";
    candidates.push({
      document,
      summary: `A ${w} × ${d} m ${option.family ? `${option.family}-shaped ` : ""}${WORDS[storeys]} mansion of about ${total} m². The front door opens into an entrance hall with ${storeys > 1 ? "the stairs in it, and " : ""}a gallery to every room.${wings}`,
      notes: asked && option.family !== asked ? [...option.notes, `These rooms don't make a good ${asked}-shaped house on this plot, so this one is a rectangle.`] : [...fitted.notes, ...option.notes, ...(shutIn(document.levels[0]) ? ["The garage doesn't reach the street side, so it has no door for a car."] : [])],
      seed: candidates.length,
      arrangement: option.id,
      variant,
      ...(auto ? { footprint: { width: w, depth: d, shape: shapeOf(w, d) } } : {}),
      cost: option.cost,
      family: option.family,
    });
  }
  const placed = fitToSite(attachGarages(candidates, request.garages), request.site);
  if (!placed.length) return none(auto ? "No layout fits: these rooms don't fit a house the planner can draw on this plot. Raise the plot size, add a floor or choose fewer rooms." : "These rooms don't fit this house. Size the house from the rooms, make it bigger, add a floor or ask for fewer rooms.");
  const scored = placed.map((c) => ({ c, order: c.cost * 4 - senseOf(c.document), hard: hardCount(assessHouseSense(c.document).findings) })).sort((a, b) => a.order - b.order);
  // One that breaks a rule no sensible house breaks is only offered where there's nothing better.
  const judged = scored.some((x) => !x.hard) ? scored.filter((x) => !x.hard) : scored;
  // The best of each shape before a second of any.
  const shapes = [...new Set(judged.map(({ c }) => c.family))].map((f) => judged.filter(({ c }) => c.family === f));
  return {
    candidates: inTurn(shapes).slice(0, intent.count).map(({ c }, seed) => {
      const { cost: _cost, sides: _sides, family: _family, ...rest } = c;
      void [_cost, _sides, _family];
      return { ...rest, seed, document: furnishPlan(c.document, c.document.id.replace(/-plan$/, "")) };
    }),
    issues: [],
  };
}

/** Whether there's a garage without a garage door. */
const shutIn = (level: Level) => Object.values(level.rooms).some((r) => r.type === "garage") && !Object.values(level.openings).some((o) => o.kind === "door" && o.garage);

/** The drawn house's ground floor with nothing inside, under fresh ids. */
function bareShell(source: PlanDocument, prefix: string): PlanDocument {
  const env = analyzeEnvelope(source.levels[0]);
  if (!env.ok) return source;
  const shell = createPlanDocument({ id: `${prefix}-plan`, name: source.name, outline: env.info.outsideRing, externalThickness: env.info.externalThickness, wallHeight: source.levels[0].defaultWallHeight, idPrefix: `${prefix}-s` });
  const rear = (source.levels[0].rearWallId && env.info.sideOfWall[source.levels[0].rearWallId]) || "north";
  const made = analyzeEnvelope(shell.levels[0]);
  const set = made.ok ? applyCommand(shell, { type: "setRearWall", wallId: made.info.sides[rear] }) : null;
  return set?.ok ? set.document : shell;
}
