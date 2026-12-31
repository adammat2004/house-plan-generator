import { analyzeEnvelope, type EnvelopeSide } from "../geometry/envelope";
import { OPPOSITE_SIDE, SIDE_NORMAL } from "../geometry/outline";
import type { PolygonWithHoles, Ring } from "../geometry/polygons";
import { rectFromPoints, type Rect } from "../geometry/vector";
import type { Level, Point2 } from "../plan/types";
import { GARDEN_MARGIN, sitePlot, siteFromLimits, turnNorth, NORTH_STEP, type Place, type PlotSide, type Site } from "../project/site";
import { compassSide, rearSideOf, streetSide, type StreetSide } from "./facing";

/**
 * How the house lies on its plot. The plan never turns, so everything on the
 * house keeps its place; the plot is turned round it instead. The plot's own
 * directions are the plan's with the house turned back to face the street:
 * in them the plot is an upright rectangle with the street along its `front`.
 */
export interface PlotLay {
  /** Degrees clockwise the house is turned from facing the street. */
  turn: number;
  /** What the plot turns about: the middle of the house. */
  about: Point2;
  /** The side the back of the house is on, and so the plot's back in its own directions. */
  rear: EnvelopeSide;
  /** The plot, and the ground the house takes up, in the plot's own directions. */
  plot: Rect;
  house: Rect;
  /** Which side of the plot the garden is on. */
  garden: PlotSide;
  /** Whether the plot is the site's own rather than one made up round the house. */
  given: boolean;
}

export type Gaps = Record<PlotSide, number>;

const mod = (v: number, by: number) => ((v % by) + by) % by;
const tidy = (v: number) => Math.round(v * 100) / 100;

/** Clockwise by degrees round a point, exact for quarter turns. */
function spun(p: Point2, about: Point2, degrees: number): Point2 {
  const t = mod(degrees, 360);
  if (t === 0) return p;
  const [c, s] = t === 90 ? [0, 1] : t === 180 ? [-1, 0] : t === 270 ? [0, -1] : [Math.cos((t * Math.PI) / 180), Math.sin((t * Math.PI) / 180)];
  const [x, y] = [p.x - about.x, p.y - about.y];
  return { x: about.x + x * c + y * s, y: about.y - x * s + y * c };
}

type Turned = Pick<PlotLay, "turn" | "about">;

/** A point of the plan in the plot's own directions, and back. */
export const toPlot = (lay: Turned, p: Point2): Point2 => spun(p, lay.about, lay.turn);
export const toPlan = (lay: Turned, p: Point2): Point2 => spun(p, lay.about, -lay.turn);

const cornersOf = (r: Rect): Point2[] => [
  { x: r.minX, y: r.minY },
  { x: r.maxX, y: r.minY },
  { x: r.maxX, y: r.maxY },
  { x: r.minX, y: r.maxY },
];

/** A rectangle in the plot's own directions, as it lies on the plan. */
export const ringOnPlan = (lay: Turned, r: Rect): Ring => cornersOf(r).map((p) => toPlan(lay, p));
export const shapeOnPlan = (lay: Turned, r: Rect): PolygonWithHoles => ({ outer: ringOnPlan(lay, r), holes: [] });
/** A rectangle of the plan's, by its bounds in the plot's own directions. */
export const boundsOnPlot = (lay: Turned, r: Rect): Rect => (lay.turn ? rectFromPoints(cornersOf(r).map((p) => toPlot(lay, p))) : r);
export const boundsOnPlan = (lay: Turned, r: Rect): Rect => (lay.turn ? rectFromPoints(ringOnPlan(lay, r)) : r);

/** The plan side a side of the plot is on, in the plot's own directions. */
export const plotEdge = (side: PlotSide, rear: EnvelopeSide): EnvelopeSide => compassSide(side === "rear" ? "back" : side, rear);

/** The side of the house, on the plan, that looks most nearly toward a side of the plot. */
export function houseSideFacing(lay: Pick<PlotLay, "turn" | "rear">, side: PlotSide): EnvelopeSide {
  // The plot lies turned the other way round the house, and `compassSide` counts clockwise.
  const order: StreetSide[] = ["back", "right", "front", "left"];
  const at = order.indexOf(side === "rear" ? "back" : side);
  return compassSide(order[mod(at - Math.round(lay.turn / 90), 4)], lay.rear);
}

/** The way out of the plot to the street, on the plan. */
export function streetward(lay: Pick<PlotLay, "turn" | "rear">): Point2 {
  return spun(SIDE_NORMAL[OPPOSITE_SIDE[lay.rear]], { x: 0, y: 0 }, -lay.turn);
}

/** A rectangle grown by a distance on each side of the plot. */
function grownBy(house: Rect, gaps: Gaps, rear: EnvelopeSide): Rect {
  const r = { ...house };
  for (const side of ["front", "left", "right", "rear"] as const) {
    const edge = plotEdge(side, rear);
    if (edge === "north") r.maxY += gaps[side];
    else if (edge === "south") r.minY -= gaps[side];
    else if (edge === "east") r.maxX += gaps[side];
    else r.minX -= gaps[side];
  }
  return r;
}

/** From each side of the house to the edge of its plot. */
export function gapsOf({ house, plot, rear }: Pick<PlotLay, "house" | "plot" | "rear">): Gaps {
  const past: Record<EnvelopeSide, number> = { north: plot.maxY - house.maxY, south: house.minY - plot.minY, east: plot.maxX - house.maxX, west: house.minX - plot.minX };
  return { front: past[plotEdge("front", rear)], left: past[plotEdge("left", rear)], right: past[plotEdge("right", rear)], rear: past[plotEdge("rear", rear)] };
}

/** The house's width along the street and its depth back from it, as it stands turned. */
export function houseSize({ house, rear }: Pick<PlotLay, "house" | "rear">): { width: number; depth: number } {
  const [w, h] = [house.maxX - house.minX, house.maxY - house.minY];
  return rear === "north" || rear === "south" ? { width: w, depth: h } : { width: h, depth: w };
}

/** The gaps round a house on a site's own plot, where it has been moved on it or its garden is at one side. */
function placedGaps(site: Site, place: Place, size: { width: number; depth: number }): Gaps {
  const { front, side, rear } = site.setbacks;
  const garden = place.garden ?? "rear";
  const usual: Gaps = { front, left: side, right: side, rear };
  // A measure the plot doesn't give is the house's and its gaps, the deep one where the garden is.
  if (garden !== "rear") [usual.rear, usual[garden]] = [garden === "front" ? side : usual[garden], Math.max(rear, usual[garden])];
  const across = (site.plot?.width ?? size.width + usual.left + usual.right) - size.width;
  const deep = (site.plot?.depth ?? size.depth + usual.front + usual.rear) - size.depth;
  const left = place.left ?? (garden === "left" ? Math.max(across / 2, across - side) : garden === "right" ? Math.min(across / 2, side) : across / 2);
  const ahead = place.front ?? (garden === "front" ? Math.max(front, deep - side) : front);
  return { front: ahead, left, right: across - left, rear: deep - ahead };
}

/** How the ground floor lies on its plot: the site's own, or one made up round the house. Null while the outline isn't closed. */
export function layOf(level: Level, site: Site | undefined): PlotLay | null {
  const env = analyzeEnvelope(level);
  if (!env.ok) return null;
  const { outsideRect, outsideRing } = env.info;
  const rear = rearSideOf(level);
  const place = site?.place;
  const base = { turn: place?.turn ?? 0, about: { x: (outsideRect.minX + outsideRect.maxX) / 2, y: (outsideRect.minY + outsideRect.maxY) / 2 }, rear, garden: place?.garden ?? ("rear" as const) };
  const house = base.turn ? rectFromPoints(outsideRing.map((p) => toPlot(base, p))) : outsideRect;
  const owned = !!site?.plot && !!(site.plot.width || site.plot.depth);
  if (!place) {
    const own = sitePlot(house, rear, site);
    if (own) return { ...base, house, plot: own, given: true };
  }
  const usual: Gaps = { front: GARDEN_MARGIN.front, left: GARDEN_MARGIN.side, right: GARDEN_MARGIN.side, rear: GARDEN_MARGIN.side, [base.garden]: GARDEN_MARGIN.rear };
  const gaps = owned && place ? placedGaps(site, place, houseSize({ house, rear })) : usual;
  return { ...base, house, plot: grownBy(house, gaps, rear), given: owned };
}

// ── Changing it ──────────────────────────────────────────────────────────

/** The least left between the house and the edge of its plot, m. */
export const LEAST_GAP = 1;
/** The longest a plot can be made, m (`siteSchema`). */
const LONGEST = 200;

const startOf = (site: Site | undefined): Site => site ?? siteFromLimits(undefined);

/** The site with these gaps round the house, its plot now one of its own. */
function withGaps(site: Site | undefined, lay: PlotLay, gaps: Gaps, place: Place): Site {
  const from = startOf(site);
  const size = houseSize(lay);
  const g = { front: tidy(gaps.front), left: tidy(gaps.left), right: tidy(gaps.right), rear: tidy(gaps.rear) };
  return {
    ...from,
    plot: { width: tidy(size.width + g.left + g.right), depth: tidy(size.depth + g.front + g.rear) },
    place: { ...place, left: g.left, front: g.front },
    // The house may stand where it's been put, so new layouts may too.
    setbacks: { front: Math.max(0, Math.min(from.setbacks.front, g.front)), side: Math.max(0, Math.min(from.setbacks.side, g.left, g.right)), rear: Math.max(0, Math.min(from.setbacks.rear, g.rear)) },
  };
}

const turnTo = (turn: number) => Math.round(mod(turn, 360) * 10) / 10 % 360;

/**
 * The house turned to face another way, the plot and the street staying where
 * they are. North is the plot's, so it's told to the plan anew.
 */
export function turnHouse(site: Site | undefined, level: Level, to: number): Site {
  const from = startOf(site);
  const lay = layOf(level, site);
  if (!lay) return from;
  const turn = turnTo(to);
  const place: Place = { ...from.place, turn };
  const north = from.north !== undefined ? { north: turnNorth(from.north, (lay.turn - turn) / NORTH_STEP) } : {};
  const now = layOf(level, { ...from, place });
  // On a plot of its own the house turns about its middle; a made-up plot is made up again round it.
  if (!lay.given || !now) return { ...from, place, ...north };
  const { left, front } = gapsOf({ house: now.house, plot: lay.plot, rear: lay.rear });
  return { ...from, place: { ...place, left: tidy(left), front: tidy(front) }, ...north };
}

const ROUND: PlotSide[] = ["rear", "right", "front", "left"];

/** The street put on another side of the house. The house, its boundaries and its garden stay where they are. */
export function moveStreet(site: Site | undefined, lay: PlotLay, side: EnvelopeSide): Site {
  const from = startOf(site);
  const now = houseSideFacing(lay, "front");
  // How many quarters clockwise round the house the street goes, seen from above.
  const quarters = { back: 0, right: 1, front: 2, left: 3 }[streetSide(side, now)];
  if (!quarters) return from;
  const turn = turnTo(lay.turn - quarters * 90);
  /** What a side of the plot is called once the street has moved. */
  const renamed = (s: PlotSide): PlotSide => ROUND[mod(ROUND.indexOf(s) - quarters, 4)];
  const kept = renamed(lay.garden);
  // The street takes the garden's side: the garden goes behind.
  const garden: PlotSide = kept === "front" ? "rear" : kept;
  const next: PlotLay = { ...lay, turn, garden, house: rectFromPoints(cornersOf(lay.house).map((p) => spun(p, lay.about, -quarters * 90))) };
  const place: Place = { ...from.place, turn, garden };
  if (!lay.given) return { ...from, place };
  const was = gapsOf(lay);
  const gaps = Object.fromEntries(ROUND.map((s) => [renamed(s), was[s]])) as Gaps;
  return withGaps(from, next, gaps, place);
}

/** The garden put on a side of the plot: the house stands toward the other. */
export function moveGarden(site: Site | undefined, garden: PlotSide): Site {
  const from = startOf(site);
  const place: Place = { ...from.place, garden };
  delete place.left;
  delete place.front;
  return { ...from, place };
}

/** One edge of the plot moved out from the house, or in, to this far from it. `least` keeps it clear of what stands in the garden. */
export function moveEdge(site: Site | undefined, lay: PlotLay, side: PlotSide, gap: number, least: Gaps = { front: LEAST_GAP, left: LEAST_GAP, right: LEAST_GAP, rear: LEAST_GAP }): Site {
  const gaps = gapsOf(lay);
  const size = houseSize(lay);
  const others = side === "left" || side === "right" ? size.width + gaps.left + gaps.right - gaps[side] : size.depth + gaps.front + gaps.rear - gaps[side];
  return withGaps(site, lay, { ...gaps, [side]: Math.min(Math.max(gap, least[side]), LONGEST - others) }, { ...startOf(site).place });
}

/** The house slid across its plot, by this far toward its right (seen from the street) and back from the street. */
export function slideHouse(site: Site | undefined, lay: PlotLay, by: { right: number; back: number }, least = LEAST_GAP): Site {
  const gaps = gapsOf(lay);
  const within = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(Math.max(v, lo), hi));
  const right = within(by.right, least - gaps.left, gaps.right - least);
  const back = within(by.back, least - gaps.front, gaps.rear - least);
  return withGaps(site, lay, { left: gaps.left + right, right: gaps.right - right, front: gaps.front + back, rear: gaps.rear - back }, { ...startOf(site).place });
}
