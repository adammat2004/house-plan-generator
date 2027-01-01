import type { PlanCommand } from "../commands/types";
import { FURNITURE_CATALOG, mountOf } from "../furniture/catalog";
import { furnishRoom, toFurniture } from "../furniture/furnish";
import { furnitureRect, rectOverlapArea } from "../furniture/geometry";
import { best, freeSpots, furnitureInRoom, occupy, roomContext, wallSpots, type Placement } from "../furniture/layout";
import type { KeepOut } from "../geometry/stairs";
import type { Rect } from "../geometry/vector";
import type { Furniture, FurnitureKind, FurnitureRotation, Id, Level } from "../plan/types";

/**
 * Makes way for new stairs in a furnished room. Pieces in the way move to the
 * nearest place in the room that takes them; failing that, a smaller version
 * takes their place, or the room is laid out again with the same pieces. Only
 * what still has nowhere to go is taken out, and it's always said.
 */

export interface Displaced {
  /** Pieces moved within the room, by name. */
  moved: string[];
  /** Pieces swapped for a smaller one. */
  smaller: Array<{ from: string; to: string }>;
  /** Pieces taken out. */
  removed: string[];
}

export interface Way extends Displaced {
  remove: Id[];
  add: Furniture[];
  /** What it costs the room, for choosing between places for the stairs. */
  loss: number;
}

export const NOTHING_DISPLACED: Displaced = { moved: [], smaller: [], removed: [] };

/** The next size down, for pieces that come in sizes. */
const SMALLER: Partial<Record<FurnitureKind, FurnitureKind>> = { dining_set_10: "dining_set_6", dining_set_6: "dining_set_4", corner_sofa: "sofa_3", sofa_3: "sofa_2" };
/** Pieces a kitchen can't do without. */
const NEEDED: ReadonlySet<FurnitureKind> = new Set(["kitchen_run", "fridge", "kitchen_island"]);
const TURNS: FurnitureRotation[] = [0, 90, 180, 270];

const labelOf = (f: Pick<Furniture, "kind">) => FURNITURE_CATALOG[f.kind].label.replace(/^(?!TV)./, (c) => c.toLowerCase());
const lossOf = (f: Furniture) => 2 + f.width * f.depth + (NEEDED.has(f.kind) ? 5 : f.kind === "wardrobe" ? 2 : 0);

const wayOf = (pairs: ReadonlyArray<{ was: Furniture; now: Furniture | null }>): Way => {
  const way: Way = { moved: [], smaller: [], removed: [], remove: [], add: [], loss: 0 };
  for (const { was, now } of pairs) {
    if (now && now.kind === was.kind && now.rotation === was.rotation && now.position.x === was.position.x && now.position.y === was.position.y) continue;
    way.remove.push(was.id);
    if (now) way.add.push(now);
    if (!now) {
      way.removed.push(labelOf(was));
      way.loss += lossOf(was);
    } else if (now.kind !== was.kind) {
      way.smaller.push({ from: labelOf(was), to: labelOf(now) });
      way.loss += 1.5;
    } else way.moved.push(labelOf(was));
  }
  return way;
};

/** The same piece, colours and all, standing somewhere else. */
const placed = (was: Furniture, p: Placement): Furniture => ({ ...was, ...toFurniture(p, was.id) });

/** How the room makes way for `stairs` (their footprint and the way onto them); `keepOut` is all the stairs on the floor, these included. `pieces` are what the room held, when its walls have moved since. */
export function makeWay(level: Level, roomId: Id, stairs: readonly Rect[], keepOut: KeepOut, prefix: string, pieces: readonly Furniture[] = furnitureInRoom(level, roomId)): Way {
  const inWay = (f: Furniture) => (mountOf(f.kind) === "floor" || mountOf(f.kind) === "rug") && stairs.some((r) => rectOverlapArea(furnitureRect(f), r) > 0.005);
  const blocked = pieces.filter(inWay).sort((a, b) => Number(NEEDED.has(b.kind)) - Number(NEEDED.has(a.kind)) || b.width * b.depth - a.width * a.depth || a.id.localeCompare(b.id));
  if (!blocked.length) return wayOf([]);

  const ctx = roomContext(level, roomId, new Set(blocked.map((f) => f.id)), keepOut);
  const spotFor = (was: Furniture, kind: FurnitureKind): Placement | null => {
    if (!ctx) return null;
    const size = kind === was.kind ? { width: was.width, depth: was.depth } : {};
    const spots: Placement[] = FURNITURE_CATALOG[kind].placement === "wall" ? wallSpots(ctx, kind, size) : freeSpots(ctx, kind, TURNS.slice(0, 2), size, 0.15);
    const p = best(spots, (s) => -Math.hypot(s.position.x - was.position.x, s.position.y - was.position.y) - (s.rotation === was.rotation ? 0 : 0.3));
    return p && { kind, position: p.position, rotation: p.rotation, width: p.width, depth: p.depth, height: p.height };
  };
  const shifted = wayOf(
    blocked.map((was) => {
      const smaller = SMALLER[was.kind];
      const spot = spotFor(was, was.kind) ?? (smaller ? spotFor(was, smaller) : null);
      if (spot) occupy(ctx!, spot);
      return { was, now: spot && placed(was, spot) };
    }),
  );
  if (!shifted.loss) return shifted;

  // Moving the pieces round them too can make the space.
  const fresh = [...(furnishRoom(level, roomId, prefix, { keepOut })?.items ?? [])];
  const claim = (kind: FurnitureKind, width: number) => {
    const i = fresh.findIndex((f) => f.kind === kind && f.width >= width - 0.05);
    return i < 0 ? null : fresh.splice(i, 1)[0];
  };
  const same = pieces.map((was) => ({ was, now: claim(was.kind, was.width) }));
  const again = wayOf(
    same.map(({ was, now }) => {
      const smaller = SMALLER[was.kind];
      const found = now ?? (smaller ? claim(smaller, 0) : null);
      return { was, now: found && placed(was, found) };
    }),
  );
  return again.loss < shifted.loss ? again : shifted;
}

/** What two rooms do between them. */
export const bothWays = (a: Way, b: Way): Way => ({
  moved: [...a.moved, ...b.moved],
  smaller: [...a.smaller, ...b.smaller],
  removed: [...a.removed, ...b.removed],
  remove: [...a.remove, ...b.remove],
  add: [...a.add, ...b.add],
  loss: a.loss + b.loss,
});

export const makeWayCommand = (levelId: Id, way: Way): PlanCommand => ({ type: "replaceFurniture", levelId, remove: way.remove, add: way.add });

const listed = (names: readonly string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
/** "the armchair and 2 bookcases". */
function counted(names: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  return listed([...counts].map(([n, k]) => (k === 1 ? `the ${n}` : `${k} of the ${n}s`)));
}

/** What making way did to the room, in words, or "" when nothing was in the way. */
export function displacedText({ moved, smaller, removed }: Displaced): string {
  const plural = (names: readonly string[]) => names.length > 1 || /units$/.test(names[0]);
  const parts = [
    ...(moved.length ? [`${counted(moved)} ${plural(moved) ? "were" : "was"} moved`] : []),
    ...smaller.map(({ from, to }) => `the ${from} was swapped for a ${to}`),
    ...(removed.length ? [`${counted(removed)} ${plural(removed) ? "were" : "was"} taken out`] : []),
  ];
  return parts.length ? `To make way for them, ${listed(parts)}.` : "";
}
