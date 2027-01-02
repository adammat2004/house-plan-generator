import { applyCommand } from "../commands/apply";
import { roomAtPoint, roomRegion } from "../design/analysis";
import { roundToPrecision } from "../geometry/numeric";
import { levelKeepOut, type KeepOut } from "../geometry/stairs";
import { floorsOf, levelById } from "../plan/levels";
import type { Furniture, FurnitureKind, Id, Level, PlanDocument, Point2, RoomType } from "../plan/types";
import { FURNITURE_CATALOG, mountOf, takesRoom } from "./catalog";
import { canFurnish, furnishRoom, toFurniture } from "./furnish";
import { backDirection, furnitureRect, halfExtents, rectOverlapArea } from "./geometry";
import { furnitureIssues } from "./issues";
import { GRAND_FROM } from "./leisure";
import { best, coversWindow, freeSpots, furnitureInRoom, occupy, roomContext, wallSpots, type Placement, type RoomContext } from "./layout";
import { spotFor } from "./spot";

/**
 * Puts the furniture right after the rooms round it change. Taking out a wall
 * leaves the units that stood against it in the middle of the floor; a new
 * door opens onto a wardrobe; a partition runs through a sofa. Only what the
 * change broke is touched: pieces that stood that way before stay. What can
 * move to the nearest good place does, and a room whose main pieces lost
 * their place is laid out again with the same pieces.
 */

export interface SettleOptions {
  /** Rooms that took over other rooms' uses, by the room whose furniture each now gets. */
  furnitureFrom?: ReadonlyMap<Id, Id>;
  /**
   * For edits made by hand, where someone is part-way through something and
   * can see the plan: furniture on the far side of a wall just drawn stays
   * there, and a piece with no good place left stays where it is (shown as a
   * problem) rather than being taken out.
   */
  byHand?: boolean;
}

type Kinds = ReadonlySet<FurnitureKind>;
const kinds = (...k: FurnitureKind[]): Kinds => new Set(k);

/** What the rest of a room is arranged round. */
const ANCHORS = kinds("kitchen_run", "bed_king", "bed_double", "bed_single", "sofa_3", "sofa_2", "corner_sofa", "bath", "freestanding_bath", "swimming_pool", "pool_table", "cinema_screen");
/** What goes along when a piece moves. */
const COMPANIONS: Partial<Record<FurnitureKind, Kinds>> = {
  kitchen_run: kinds("fridge", "kitchen_island"),
  bed_king: kinds("bedside_table"),
  bed_double: kinds("bedside_table"),
  bed_single: kinds("bedside_table"),
  sofa_3: kinds("coffee_table", "armchair", "tv_unit"),
  sofa_2: kinds("coffee_table", "armchair", "tv_unit"),
  corner_sofa: kinds("coffee_table", "armchair", "tv_unit"),
  swimming_pool: kinds("lounger", "hot_tub"),
  cinema_screen: kinds("cinema_seats"),
};
/** What makes way for a piece that moves, but stays near where it was. */
const MAKES_WAY: Partial<Record<FurnitureKind, Kinds>> = { kitchen_run: kinds("dining_set_4", "dining_set_6", "dining_set_8", "dining_set_round", "dining_set_10") };
const BEDS = kinds("bed_king", "bed_double", "bed_single");
/** The next size down, for pieces that come in sizes. */
const SMALLER: Partial<Record<FurnitureKind, FurnitureKind>> = { dining_set_10: "dining_set_8", dining_set_8: "dining_set_6", dining_set_6: "dining_set_4", corner_sofa: "sofa_3", double_basin: "basin", freestanding_bath: "bath", sofa_3: "sofa_2", bed_king: "bed_double", bed_double: "bed_single" };
/** Kitchen units shorter than this aren't a kitchen, m. */
const LEAST_RUN = 1.8;
/** The width of one kitchen unit, m. */
const MODULE = 0.6;
/** A gap in a wall wide enough to walk through, m. */
const WAY_THROUGH = 0.6;

const BEDROOM = kinds("bed_king", "bed_double", "bed_single", "bedside_table", "wardrobe", "chest_of_drawers", "bunk_bed", "cot", "dressing_table");
const SANITARY = kinds("toilet", "basin", "bath", "shower", "double_basin", "freestanding_bath");
const KITCHEN = kinds("kitchen_run", "kitchen_island", "fridge", "cooker");
const LIVING = kinds("sofa_3", "sofa_2", "coffee_table", "tv_unit", "dining_set_4", "dining_set_6", "dining_set_8", "dining_set_round", "dining_table", "sideboard", "daybed", "piano", "corner_sofa", "dining_set_10", "grand_piano");
/** Rooms for spending time in, where a sofa or a table is at home. */
const LOUNGES: ReadonlySet<RoomType> = new Set(["living", "dining", "games", "library", "playroom", "cinema", "wine_cellar"]);
/** Pieces made for one kind of room. */
const ONLY_IN: Partial<Record<FurnitureKind, ReadonlySet<RoomType>>> = {
  swimming_pool: new Set(["pool"]),
  cinema_screen: new Set(["cinema"]),
  cinema_seats: new Set(["cinema"]),
  sauna: new Set(["spa", "pool", "gym", "bathroom"]),
  hot_tub: new Set(["spa", "pool"]),
};
const isBedroom = (t: RoomType) => t === "bedroom" || t === "primary_bedroom";
const isBathroom = (t: RoomType) => t === "bathroom" || t === "ensuite" || t === "wc";
const isKitchen = (t: RoomType) => t === "kitchen" || t === "kitchen_dining";

/** Whether a piece has no business in a room of this use. */
function foreign(kind: FurnitureKind, type: RoomType): boolean {
  if (type === "unspecified" || type === "other") return false;
  if (ONLY_IN[kind]) return !ONLY_IN[kind]!.has(type);
  if (SANITARY.has(kind)) return !isBathroom(type) && !(type === "spa" && kind === "shower");
  if (KITCHEN.has(kind)) return !isKitchen(type);
  if (kind === "car") return type !== "garage";
  if (isBathroom(type)) return true;
  if (BEDROOM.has(kind)) return !isBedroom(type) && !((type === "storage" || type === "dressing") && (kind === "wardrobe" || kind === "chest_of_drawers"));
  if (LIVING.has(kind)) return !LOUNGES.has(type) && !isKitchen(type) && !(kind === "sofa_2" && type === "primary_bedroom");
  if (kind === "washing_machine") return type !== "utility" && !isKitchen(type) && type !== "storage" && type !== "garage";
  return false;
}

const dist = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const areaOf = (f: { width: number; depth: number }) => f.width * f.depth;

/** Whether a piece that belongs against a wall has one at its back; free-standing kinds always do. */
function backed(ctx: RoomContext, f: Furniture): boolean {
  if (FURNITURE_CATALOG[f.kind].placement === "free") return true;
  // In a big room the seating stands round the fire or the TV, not against the walls.
  if (ctx.area >= GRAND_FROM && /sofa/.test(f.kind)) return true;
  const back = backDirection(f.rotation);
  const half = halfExtents(f);
  const line = back.x ? f.position.x + back.x * half.x : f.position.y + back.y * half.y;
  const [at, reach] = back.x ? [f.position.y, half.y] : [f.position.x, half.x];
  const behind = ctx.edges
    .filter((e) => e.normal.x === back.x && e.normal.y === back.y && Math.abs(e.line - line) < 0.12)
    .map((e) => ({ from: Math.max(e.from, at - reach), to: Math.min(e.to, at + reach) }))
    .filter((e) => e.to > e.from)
    .sort((a, b) => a.from - b.from);
  // A long piece standing across an opening has wall at both ends and still blocks the way through.
  if (behind.some((e, i) => i > 0 && e.from - behind[i - 1].to > WAY_THROUGH)) return false;
  return behind.reduce((sum, e) => sum + e.to - e.from, 0) >= reach * 1.2;
}

/** The pieces of a floor that stand badly: in a wall or doorway, on each other, over a window, or with no wall behind them. */
function standingBadly(level: Level, keepOut: KeepOut): Set<Id> {
  const bad = new Set(furnitureIssues(level, keepOut).keys());
  const contexts = new Map<Id, RoomContext | null>();
  for (const f of Object.values(level.furniture)) {
    if (bad.has(f.id)) continue;
    const roomId = roomAtPoint(level, f.position);
    if (!roomId) continue;
    if (!contexts.has(roomId)) contexts.set(roomId, roomContext(level, roomId));
    const ctx = contexts.get(roomId);
    if (!ctx) continue;
    const body = furnitureRect(f);
    if (!backed(ctx, f) || coversWindow(ctx, f, body, 0.02)) bad.add(f.id);
  }
  return bad;
}

const shapeOf = (level: Level, roomId: Id) => JSON.stringify(roomRegion(level, roomId)?.clear ?? null);

/** Which of the rooms there now is what became of each room there was: itself, the one it was joined into, or the larger part. */
export function roomsNow(before: Level, after: Level): Map<Id, Id> {
  const out = new Map<Id, Id>();
  for (const room of Object.values(before.rooms)) {
    if (after.rooms[room.id] && shapeOf(before, room.id) === shapeOf(after, room.id)) {
      out.set(room.id, room.id);
      continue;
    }
    const clear = roomRegion(before, room.id)?.clear.flatMap((p) => p.outer) ?? [];
    if (!clear.length) continue;
    const [x0, x1] = [Math.min(...clear.map((p) => p.x)), Math.max(...clear.map((p) => p.x))];
    const [y0, y1] = [Math.min(...clear.map((p) => p.y)), Math.max(...clear.map((p) => p.y))];
    const votes = new Map<Id, number>();
    for (let i = 0; i < 12; i++) {
      for (let j = 0; j < 12; j++) {
        const p = { x: x0 + ((x1 - x0) * (i + 0.5)) / 12, y: y0 + ((y1 - y0) * (j + 0.5)) / 12 };
        if (roomAtPoint(before, p) !== room.id) continue;
        const now = roomAtPoint(after, p);
        if (now) votes.set(now, (votes.get(now) ?? 0) + 1);
      }
    }
    const [most] = [...votes].sort((a, b) => b[1] - a[1]);
    if (most) out.set(room.id, most[0]);
  }
  return out;
}

interface Arranged {
  items: Furniture[];
  /** What the room gives up: pieces with no place, or a smaller size. */
  loss: number;
}

const worth = (f: Furniture) => !takesRoom(f.kind) ? 0.3 : 2 + areaOf(f) + (ANCHORS.has(f.kind) || SANITARY.has(f.kind) || f.kind === "fridge" ? 5 : 0);
/** The same piece, colours and all, standing somewhere else. */
const moved = (was: Furniture, p: Placement): Furniture => ({ ...was, ...toFurniture(p, was.id) });
/** Biggest and most needed first, so the small things fit round them. */
const byWorth = (a: Furniture, b: Furniture) => worth(b) - worth(a) || a.id.localeCompare(b.id);

/** Moves only the pieces given, each to the nearest place that takes it. */
function shifted(level: Level, roomId: Id, pool: Furniture[], loose: ReadonlySet<Id>, keepOut: KeepOut): Arranged {
  const staying = pool.filter((f) => !loose.has(f.id));
  // Pieces that aren't this room's own any more (they stand across a new wall) aren't in its way.
  const ctx = roomContext(withOnly(level, roomId, staying), roomId, new Set(), keepOut);
  const items = [...staying];
  let loss = 0;
  // Tables go back last, so the units and the fridge get the wall together.
  const waits = (f: Furniture) => Number(pool.some((p) => loose.has(p.id) && MAKES_WAY[p.kind]?.has(f.kind)));
  for (const was of pool.filter((f) => loose.has(f.id)).sort((a, b) => waits(a) - waits(b) || byWorth(a, b))) {
    // What belongs with a main piece that has moved goes to it, a fridge to the units, not back to where it was.
    const follows = items.some((f) => COMPANIONS[f.kind]?.has(was.kind) && loose.has(f.id));
    const now = ctx && ((follows ? spotFor(ctx, items, was.kind, { width: was.width }) : null) ?? nearest(ctx, was));
    if (!now || stranded(now, items)) {
      loss += worth(was);
      continue;
    }
    if (now.kind !== was.kind) loss += 1.5;
    else if (now.width < was.width - 0.05) loss += 0.5;
    occupy(ctx, now);
    items.push(moved(was, now));
  }
  return { items, loss };
}

/** A bedside table that wouldn't be beside the bed. */
function stranded(spot: Placement, items: Furniture[]): boolean {
  if (spot.kind !== "bedside_table") return false;
  const beds = items.filter((f) => BEDS.has(f.kind));
  return beds.length > 0 && beds.every((bed) => dist(bed.position, spot.position) > Math.hypot(bed.width / 2 + spot.width, bed.depth / 2));
}

/** Whether kitchen units would butt up against other furniture, as a sofa's arm. */
function crowded(ctx: RoomContext, spot: Placement): boolean {
  const { minX, minY, maxX, maxY } = furnitureRect(spot);
  const round = { minX: minX - 0.3, minY: minY - 0.3, maxX: maxX + 0.3, maxY: maxY + 0.3 };
  return ctx.bodies.some((b) => rectOverlapArea(round, b) > 0);
}

function nearest(ctx: RoomContext, was: Furniture): Placement | null {
  for (const kind of [was.kind, SMALLER[was.kind]]) {
    if (!kind) continue;
    const size = kind === was.kind ? { width: was.width, depth: was.depth } : {};
    const spots: Placement[] = FURNITURE_CATALOG[kind].placement === "wall" ? wallSpots(ctx, kind, size) : freeSpots(ctx, kind, was.kind === "armchair" ? [0, 90, 180, 270] : [0, 90], size, 0.15);
    const spot = best(spots, (s) => -dist(s.position, was.position) - (s.rotation === was.rotation ? 0 : 0.3) - (kind === "kitchen_run" && crowded(ctx, s) ? 1 : 0));
    if (spot) return spot;
  }
  // Units come in modules: a shorter run on a wall beats a full one in the middle of the floor.
  if (was.kind === "kitchen_run" && was.width - MODULE >= LEAST_RUN - 1e-6) return nearest(ctx, { ...was, width: roundToPrecision(was.width - MODULE) });
  return null;
}

/** Lays the room out afresh for its use with the pieces it has, then finds places for what the usual layout doesn't include. */
function laidOut(level: Level, roomId: Id, pool: Furniture[], keepOut: KeepOut, prefix: string, fill: boolean): Arranged {
  const run = pool.find((f) => f.kind === "kitchen_run");
  const fresh = [...(furnishRoom(withOnly(level, roomId, []), roomId, prefix, { keepOut, ...(run ? { kitchenNear: run.position } : {}) })?.items ?? [])];
  const ctx = roomContext(withOnly(level, roomId, []), roomId, new Set(), keepOut);
  const items: Furniture[] = [];
  const left: Furniture[] = [];
  let loss = 0;
  const claim = (test: (f: Furniture) => boolean) => {
    const i = fresh.findIndex(test);
    return i < 0 ? null : fresh.splice(i, 1)[0];
  };
  for (const was of [...pool].sort(byWorth)) {
    const smaller = SMALLER[was.kind];
    const now =
      claim((f) => f.kind === was.kind && f.width >= was.width - 0.05) ??
      claim((f) => f.kind === was.kind && (was.kind !== "kitchen_run" || f.width >= LEAST_RUN)) ??
      (smaller ? claim((f) => f.kind === smaller) : null);
    if (!now) {
      left.push(was);
      continue;
    }
    if (now.kind !== was.kind) loss += 1.5;
    else if (now.width < was.width - 0.05) loss += 0.5;
    items.push(moved(was, { kind: now.kind, position: now.position, rotation: now.rotation, width: now.width, depth: now.depth, height: now.height }));
  }
  // A room given a new use gets what that use needs.
  if (fill) items.push(...fresh);
  if (ctx) for (const f of items) occupy(ctx, f);
  for (const was of left) {
    const spot = ctx && (spotFor(ctx, items, was.kind, { width: was.width }) ?? (SMALLER[was.kind] ? spotFor(ctx, items, SMALLER[was.kind]!, {}) : null));
    if (!spot || stranded(spot, items)) {
      loss += worth(was);
      continue;
    }
    if (spot.kind !== was.kind) loss += 1.5;
    const now = moved(was, { kind: spot.kind, position: spot.position, rotation: spot.rotation, width: spot.width, depth: spot.depth, height: spot.height });
    occupy(ctx!, now);
    items.push(now);
  }
  return { items, loss };
}

/** The floor with only these pieces in one room. */
function withOnly(level: Level, roomId: Id, items: Furniture[]): Level {
  const furniture = { ...level.furniture };
  for (const f of furnitureInRoom(level, roomId)) delete furniture[f.id];
  for (const f of items) furniture[f.id] = f;
  return { ...level, furniture };
}

/** The plan after a change to its rooms, with the furniture that change displaced put right. */
export function settle(before: PlanDocument, after: PlanDocument, idPrefix: string, { furnitureFrom, byHand = false }: SettleOptions = {}): PlanDocument {
  let doc = after;
  for (const old of floorsOf(before)) {
    const level = levelById(after, old.id);
    if (!level || (level.walls === old.walls && level.openings === old.openings && level.rooms === old.rooms)) continue;
    if (!Object.keys(level.furniture).length) continue;
    const keepOut = levelKeepOut(after, level.id);
    const now = roomsNow(old, level);
    const wasBad = standingBadly(old, levelKeepOut(before, old.id));
    const isBad = standingBadly(level, keepOut);

    // Whose room each piece stands in now, which for a piece the wrong side of a new wall isn't where it is.
    const pools = new Map<Id, Furniture[]>(Object.keys(level.rooms).map((id) => [id, []]));
    const stray = new Set<Id>();
    const gone: Id[] = [];
    const takenOver = new Map([...(furnitureFrom ?? [])].map(([to, from]) => [from, to]));
    for (const f of Object.values(level.furniture)) {
      // What stands on a piece goes where the piece does.
      if (mountOf(f.kind) === "top") continue;
      const from = old.furniture[f.id] ? roomAtPoint(old, old.furniture[f.id].position) : null;
      const stands = roomAtPoint(level, f.position);
      const madeHere = byHand && stands && !old.rooms[stands] && !furnitureIssues(level, keepOut).has(f.id);
      const home = madeHere ? stands : from ? (takenOver.get(from) ?? now.get(from) ?? null) : stands;
      if (!home) {
        if (from) gone.push(f.id);
        continue;
      }
      pools.get(home)?.push(f);
      if (home !== stands) stray.add(f.id);
    }

    for (const room of Object.values(level.rooms)) {
      const pool = pools.get(room.id)!;
      const parts = [...now].filter(([, to]) => to === room.id).map(([from]) => old.rooms[from]);
      // Pinned rooms are left exactly as they are.
      if (room.locked) continue;
      // A room drawn by hand has no use yet, so there's nothing to furnish it for.
      if (byHand && !parts.length && !pool.some((f) => stray.has(f.id) || (isBad.has(f.id) && !wasBad.has(f.id)))) continue;
      const made = !parts.length;
      const newUse = made || furnitureFrom?.has(room.id) || (parts.length === 1 && parts[0].type !== room.type);
      // Someone who takes a wall out by hand still has a bed in what's now the kitchen; it's theirs to move or delete.
      const unsuited = newUse || (parts.length > 1 && !byHand) ? pool.filter((f) => foreign(f.kind, room.type)) : [];
      const kept = pool.filter((f) => !unsuited.includes(f));
      const loose = new Set(kept.filter((f) => stray.has(f.id) || (isBad.has(f.id) && !wasBad.has(f.id))).map((f) => f.id));
      const refit = !furnitureFrom?.has(room.id) && newUse && canFurnish(room.type) && (made || pool.length > 0);
      if (!loose.size && !unsuited.length && !refit) continue;

      let arranged: Arranged;
      if (refit || furnitureFrom?.has(room.id)) arranged = laidOut(level, room.id, kept, keepOut, `${idPrefix}${room.id}`, refit);
      else {
        const anchored = kept.some((f) => loose.has(f.id) && ANCHORS.has(f.kind));
        const along = new Set(loose);
        for (const f of kept) if (loose.has(f.id)) for (const c of kept) if (COMPANIONS[f.kind]?.has(c.kind) || MAKES_WAY[f.kind]?.has(c.kind)) along.add(c.id);
        arranged = shifted(level, room.id, kept, anchored ? along : loose, keepOut);
        // Only when moving pieces can't keep them all is the whole room laid out again.
        // Not by hand with another room's furniture in it: that would lay the kitchen out round a bed.
        if (arranged.loss && !(byHand && parts.length > 1 && kept.some((f) => foreign(f.kind, room.type)))) {
          const again = laidOut(level, room.id, kept, keepOut, `${idPrefix}${room.id}`, false);
          if (again.loss < arranged.loss) arranged = again;
        }
      }
      // By hand, what found no place stays put, so of the ways to arrange the rest the one that leaves least standing badly is kept.
      if (byHand && arranged.loss && !refit) {
        const placed = new Set(arranged.items.map((f) => f.id));
        const round = shifted(level, room.id, kept, new Set([...loose].filter((id) => placed.has(id))), keepOut).items;
        const whole = (items: Furniture[]) => [...items, ...kept.filter((f) => !items.some((i) => i.id === f.id))];
        const badly = (items: Furniture[]) => [...standingBadly(withOnly(level, room.id, items), keepOut)].filter((id) => items.some((f) => f.id === id)).length;
        const [least] = [kept, whole(round), whole(arranged.items)].map((items) => ({ items, bad: badly(items) })).sort((a, b) => a.bad - b.bad);
        arranged = { items: least.items, loss: 0 };
      }
      const add = arranged.items.filter((f) => level.furniture[f.id] !== f);
      const stays = (f: Furniture) => byHand && !unsuited.includes(f) && !arranged.items.some((i) => i.id === f.id);
      const remove = pool.filter((f) => !arranged.items.includes(f) && !stays(f)).map((f) => f.id);
      if (!add.length && !remove.length) continue;
      const result = applyCommand(doc, { type: "replaceFurniture", levelId: level.id, remove, add });
      if (result.ok) doc = result.document;
    }
    if (gone.length) {
      const result = applyCommand(doc, { type: "replaceFurniture", levelId: level.id, remove: gone, add: [] });
      if (result.ok) doc = result.document;
    }
  }
  return doc;
}

const labelOf = (kind: FurnitureKind) => FURNITURE_CATALOG[kind].label.replace(/^(?!TV)./, (c) => c.toLowerCase());
const listed = (names: readonly string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const several = (label: string) => (/units$|drawers$|shelving$/.test(label) ? label : label.startsWith("dining table") ? label.replace("table", "tables") : `${label}s`);
function named(kinds: readonly FurnitureKind[], article: "the" | "a"): string {
  const counts = new Map<string, number>();
  for (const k of kinds) counts.set(labelOf(k), (counts.get(labelOf(k)) ?? 0) + 1);
  return listed([...counts].map(([l, n]) => (n > 1 ? (article === "the" ? `the ${n} ${several(l)}` : `${n} ${several(l)}`) : article === "the" ? `the ${l}` : /units$/.test(l) ? l : `${/^[aeiou]/.test(l) ? "an" : "a"} ${l}`)));
}
const were = (kinds: readonly FurnitureKind[]) => (kinds.length > 1 || kinds[0] === "kitchen_run" ? "were" : "was");
const COMPASS = (d: Point2) => (d.y > 0.5 ? "north" : d.y < -0.5 ? "south" : d.x > 0.5 ? "east" : "west");

/** Pieces that only shuffled along with a wall (under 0.6 m) aren't worth a mention. */
export interface FurnitureChange {
  roomId: Id;
  room: string;
  moved: FurnitureKind[];
  smaller: Array<{ from: FurnitureKind; to: FurnitureKind }>;
  added: FurnitureKind[];
  removed: FurnitureKind[];
  /** The wall the kitchen units now stand on, when they moved. */
  kitchenOn?: string;
  /** Whether they lost a module or more to fit there. */
  kitchenShorter?: boolean;
}

/** What became of the furniture between two states of a plan, room by room. */
export function furnitureChanges(before: PlanDocument, after: PlanDocument): FurnitureChange[] {
  const out = new Map<Id, FurnitureChange>();
  const of = (level: Level, roomId: Id | null) => {
    const id = roomId && level.rooms[roomId] ? roomId : "";
    if (!out.has(id)) out.set(id, { roomId: id, room: level.rooms[id]?.name ?? "the house", moved: [], smaller: [], added: [], removed: [] });
    return out.get(id)!;
  };
  for (const old of floorsOf(before)) {
    const level = levelById(after, old.id);
    if (!level || level.furniture === old.furniture) continue;
    const now = roomsNow(old, level);
    for (const f of Object.values(old.furniture)) {
      const g = level.furniture[f.id];
      const from = roomAtPoint(old, f.position);
      if (!g) of(level, from ? (now.get(from) ?? null) : null).removed.push(f.kind);
      else if (g.kind !== f.kind) of(level, roomAtPoint(level, g.position)).smaller.push({ from: f.kind, to: g.kind });
      else if (dist(f.position, g.position) > 0.6 || f.rotation !== g.rotation) {
        const change = of(level, roomAtPoint(level, g.position));
        change.moved.push(f.kind);
        if (f.kind === "kitchen_run") {
          change.kitchenOn = COMPASS(backDirection(g.rotation));
          change.kitchenShorter = g.width < f.width - 0.05;
        }
      }
    }
    for (const g of Object.values(level.furniture)) if (!old.furniture[g.id]) of(level, roomAtPoint(level, g.position)).added.push(g.kind);
  }
  return [...out.values()];
}

/** The same in words: "In Kitchen / Living, the kitchen units were moved to the north wall." */
export function furnitureText(changes: readonly FurnitureChange[]): string {
  return changes
    .map((c) => {
      const rest = c.moved.filter((k) => k !== "kitchen_run" || !c.kitchenOn);
      const parts = [
        ...(c.kitchenOn ? [`the kitchen units were moved to stand against the ${c.kitchenOn} wall${c.kitchenShorter ? " (a shorter run, to fit)" : ""}`] : []),
        ...(rest.length > 3 ? ["the furniture was rearranged round the change"] : rest.length ? [`${named(rest, "the")} ${were(rest)} moved`] : []),
        ...c.smaller.map(({ from, to }) => `the ${labelOf(from)} was swapped for a ${labelOf(to)}`),
        ...(c.added.length ? [`${named(c.added, "a")} ${were(c.added)} put in`] : []),
        ...(c.removed.length ? [`${named(c.removed, "the")} ${were(c.removed)} taken out`] : []),
      ];
      return parts.length ? `In ${c.room}, ${listed(parts)}.` : "";
    })
    .filter(Boolean)
    .join(" ");
}
