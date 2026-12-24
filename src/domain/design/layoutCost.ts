import type { EnvelopeSide } from "../geometry/outline";
import type { Ring } from "../geometry/polygons";
import { frontCost } from "./streetFront";
import type { LabeledRoom, LayoutPlan } from "./wingLayout";

/**
 * What every planner's layouts are charged on top of its own score, so each
 * keeps the same two things in mind however it arranges rooms: how the house
 * looks from the street, and whether its rooms are the sizes asked for.
 */

/** A room may be this many times its target before it counts as too big. */
const ROOMY = 1.4;
/** What each further multiple of its target costs, and the master being smaller than another bedroom, per share of it missing. */
const COST = { oversize: 1.5, smallMaster: 6 } as const;

/** What a room's size is judged from. */
export interface SizedRoom {
  kind: LabeledRoom["kind"];
  type: LabeledRoom["type"];
  target?: number;
  area: number;
}

const areaOf = (r: LabeledRoom) => r.rects.reduce((sum, q) => sum + (q.maxX - q.minX) * (q.maxY - q.minY), 0);

/** The cost of rooms far bigger than asked for, and of a master bedroom that isn't the biggest. */
export function sizeCost(rooms: readonly SizedRoom[]): number {
  let cost = 0;
  let master = 0;
  let biggest = 0;
  for (const r of rooms) {
    if (r.kind === "hall" || !r.target) continue;
    const { area } = r;
    cost += COST.oversize * Math.max(0, area / r.target - ROOMY);
    if (r.type === "primary_bedroom") master = area;
    if (r.type === "bedroom") biggest = Math.max(biggest, area);
  }
  return cost + (master > 0 && biggest > master ? COST.smallMaster * (1 - master / biggest) : 0);
}

/** One floor's whole charge. */
export const layoutCost = (rooms: readonly LabeledRoom[], ring: Ring, rear: EnvelopeSide): number => frontCost(rooms, ring, rear) + sizeCost(rooms.map((r) => ({ ...r, area: areaOf(r) })));

/** Charges each layout, then puts the best first. */
export function bestFirst(plans: LayoutPlan[], ring: Ring, rear: EnvelopeSide): void {
  for (const p of plans) p.score += layoutCost(p.rooms, ring, rear);
  plans.sort((a, b) => a.score - b.score || a.id.localeCompare(b.id));
}
