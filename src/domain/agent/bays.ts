import type { PlanCommand } from "../commands";
import { BAY, ELEMENT_LIMITS } from "../exterior/catalog";
import { extensionWallIds } from "../exterior/extensions";
import type { EnvelopeSide } from "../geometry/envelope";
import { deriveLevelGeometry, openingHostIntervals } from "../geometry/derive";
import { roundToPrecision } from "../geometry/numeric";
import { pointAtParam } from "../geometry/walls";
import type { Id, Level, Window } from "../plan/types";
import { wallsFacing } from "./exteriorTools";

/** Where along a side something stands, seen from outside facing it. */
export type Along = "left" | "centre" | "right";
const SHARE: Record<Along, number> = { left: 0.18, centre: 0.5, right: 0.82 };
/** Clear wall between a bay and the next window or door, and beside a corner or an inside wall, m. */
const BETWEEN = 0.35;
const EDGE = 0.15;

/** Left to right along a side, as someone facing it sees it. */
export const ACROSS: Record<EnvelopeSide, (p: { x: number; y: number }) => number> = { south: (p) => p.x, north: (p) => -p.x, east: (p) => p.y, west: (p) => -p.y };

export interface BayFit {
  windowId: Id;
  /** The bay's centre in left-to-right metres, to stand another over it. */
  centre: number;
  width: number;
  command: PlanCommand;
}

/**
 * Turns the window nearest a place on a side into a bay, widened as far as
 * the wall lets it, up to what a bay usually is. `over` asks for the one
 * above another bay, in line with it. Null when no window there has the room.
 */
export function bayFit(level: Level, side: EnvelopeSide, place: Along | { over: number }, taken: ReadonlySet<Id>, porchOverDoor = false, widest: number = BAY.width.max): BayFit | null {
  const geometry = deriveLevelGeometry(level);
  const own = extensionWallIds(level);
  const walls = wallsFacing(level, side).filter((id) => !own.has(id));
  const across = ACROSS[side];
  const ends = walls.flatMap((id) => {
    const axis = geometry.axes.get(id)!;
    return [across(axis.start), across(axis.end)];
  });
  if (!ends.length) return null;
  const [lo, hi] = [Math.min(...ends), Math.max(...ends)];
  const target = typeof place === "object" ? place.over : lo + (hi - lo) * SHARE[place];
  const windows = Object.values(level.openings).filter((o): o is Window => o.kind === "window" && walls.includes(o.wallId) && !taken.has(o.id) && !o.bay);
  const away = (w: Window) => Math.abs(across(pointAtParam(geometry.axes.get(w.wallId)!, w.offset + w.width / 2)) - target);
  for (const w of windows.sort((a, b) => away(a) - away(b))) {
    // Not one on the far side of the house from where it was asked for.
    if (away(w) > Math.max(2, (hi - lo) * 0.3)) return null;
    const axis = geometry.axes.get(w.wallId)!;
    const mid = w.offset + w.width / 2;
    const span = openingHostIntervals(geometry, w.wallId).find(([a, b]) => mid > a && mid < b);
    if (!span) continue;
    let [from, to] = [span[0] + EDGE, span[1] - EDGE];
    for (const o of Object.values(level.openings)) {
      if (o.wallId !== w.wallId || o.id === w.id) continue;
      const clear = o.kind === "door" && porchOverDoor ? Math.max(BETWEEN, (ELEMENT_LIMITS.porch.width.default - o.width) / 2 + 0.15) : BETWEEN;
      if (o.offset > mid) to = Math.min(to, o.offset - clear);
      else from = Math.max(from, o.offset + o.width + clear);
    }
    const width = Math.min(widest, Math.floor((to - from) * 20) / 20);
    if (width < BAY.width.min) continue;
    // In line with the bay below where it can be, else about its own middle.
    const start = axis.start;
    const wanted = typeof place === "object" ? Math.abs(place.over - across(start)) : mid;
    const offset = Math.min(Math.max(wanted - width / 2, from), to - width);
    const top = w.sillHeight + w.height;
    return {
      windowId: w.id,
      centre: across(pointAtParam(axis, offset + width / 2)),
      width,
      command: { type: "updateOpening", openingId: w.id, changes: { offset: roundToPrecision(offset), width: roundToPrecision(width), sillHeight: BAY.sill, height: roundToPrecision(top - BAY.sill), bay: true, shutters: null } },
    };
  }
  return null;
}

/**
 * A bay for each floor asked for: the ground floor's, and with `both` one
 * right over it, the pair as wide as each other and in line where they can be.
 */
export function bayFits(levels: readonly Level[], side: EnvelopeSide, at: Along, both: boolean, porchOverDoor = false): { low: BayFit | null; high: BayFit | null } {
  const none: ReadonlySet<Id> = new Set();
  const low = bayFit(levels[0], side, at, none, porchOverDoor);
  if (!low || !both || levels.length < 2) return { low, high: null };
  const high = bayFit(levels[1], side, { over: low.centre }, none, false, low.width);
  if (!high) return { low, high };
  const matched = bayFit(levels[0], side, { over: high.centre }, none, porchOverDoor, high.width);
  return { low: matched?.windowId === low.windowId ? matched : low, high };
}
