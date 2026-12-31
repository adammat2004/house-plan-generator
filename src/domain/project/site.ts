import { z } from "zod";
import type { PlotLimits } from "../design/footprint";
import type { EnvelopeSide } from "../geometry/envelope";
import { OPPOSITE_SIDE } from "../geometry/outline";
import type { Rect } from "../geometry/vector";
import { tracedSite } from "../site/fit";

/** A point as the map gives it: WGS84 longitude and latitude, degrees. */
export const lonLatSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
export type LonLat = z.infer<typeof lonLatSchema>;

/** What a side of the site is, for its gap: the road side, the back, or a side. */
export const EDGE_ROLES = ["front", "side", "rear"] as const;
export type EdgeRole = (typeof EDGE_ROLES)[number];

/**
 * One edge of a traced boundary, from corner i to corner i + 1. Only what the
 * user said is kept: whether it meets the road (or the lane the site is
 * reached by), a role they chose over the one worked out, and a gap they typed.
 */
export const siteEdgeSchema = z.object({
  road: z.boolean().optional(),
  role: z.enum(EDGE_ROLES).optional(),
  setback: z.number().min(0).max(100).optional(),
});
export type SiteEdge = z.infer<typeof siteEdgeSchema>;

/** The grids a site's drawings can be exported in. */
export const EXPORT_GRIDS = ["EPSG:2157"] as const;
export type ExportGrid = (typeof EXPORT_GRIDS)[number];

/**
 * A site traced on the map. Corners are kept exactly as traced (WGS84), and
 * metres are worked out from them in the export grid, so a site in another
 * country only needs another grid. The house sits on it at `placement`:
 * metres and degrees in the site's own frame, where the road is to the south.
 */
export const tracedSiteSchema = z.object({
  boundary: z.array(lonLatSchema).min(3).max(200),
  exportGrid: z.enum(EXPORT_GRIDS),
  /** The imagery the boundary was traced on, which sets how near a limit counts as close. */
  imagery: z.string().min(1).max(60).optional(),
  edges: z.array(siteEdgeSchema).max(200).optional(),
  entrance: lonLatSchema.optional(),
  wastewater: z.array(lonLatSchema).min(3).max(200).optional(),
  placement: z.object({ x: z.number(), y: z.number(), rotation: z.number().gt(-360).lt(360) }).optional(),
});
export type TracedSite = z.infer<typeof tracedSiteSchema>;

/** The plot's four sides as seen from the street. */
export const PLOT_SIDES = ["front", "left", "right", "rear"] as const;
export type PlotSide = (typeof PLOT_SIDES)[number];

/**
 * The house's site, kept light: the plot's width (along the street) and
 * depth (from the street to the back), the gaps to leave at the front, each
 * side and the back, and which way north is. Every part is optional but the
 * gaps: a plot can be measured one way only, and north set later.
 *
 * The plot never turns the plan: its street edge is opposite the garden side
 * (the floor's rear wall), wherever that is. A traced site is turned once so
 * its road is to the south (`site/buildable.ts`); the plan never turns while
 * you work.
 */
export const siteSchema = z.object({
  plot: z.object({ width: z.number().min(4).max(400).optional(), depth: z.number().min(4).max(400).optional() }).optional(),
  /**
   * How the house lies on its plot, once someone has turned it or moved the
   * street, the garden or a boundary. The plan itself never turns: the plot is
   * drawn turned round it. Absent, the street is square in front of the house.
   */
  place: z
    .object({
      /** How far the house is turned on the plot, degrees clockwise from facing the street. */
      turn: z.number().min(0).lt(360).optional(),
      /** Which side of the plot the garden is on, as seen from the street. The back unless said. */
      garden: z.enum(PLOT_SIDES).optional(),
      /** The house's distance from the plot's left edge (seen from the street) and from the street, m, where it has been moved. Below nothing where it reaches past the edge. */
      left: z.number().min(-200).max(400).optional(),
      front: z.number().min(-200).max(400).optional(),
    })
    .optional(),
  setbacks: z.object({ front: z.number().min(0).max(100), side: z.number().min(0).max(50), rear: z.number().min(0).max(100) }),
  /** Degrees clockwise from straight up the plan to north. */
  north: z.number().min(0).lt(360).optional(),
  /** The real site, once traced. Without it the site is the plot above (no site yet). */
  traced: tracedSiteSchema.optional(),
});

export type Site = z.infer<typeof siteSchema>;
export type Setbacks = Site["setbacks"];
export type Place = NonNullable<Site["place"]>;

/** Typical of a suburban plot in Ireland or the UK: a front garden, a gap each side, a long back garden. */
export const DEFAULT_SETBACKS: Setbacks = { front: 6, side: 1, rear: 11 };

/** North in steps of this many degrees. */
export const NORTH_STEP = 15;

const round = (v: number) => Math.round(v * 100) / 100;

/** The limits planners take, m (plotSchema): below the least no house fits anyway. */
const LIMIT = { min: 4, max: 200 } as const;

/**
 * The largest house the site allows, as the planners take it: the plot less
 * its gaps. Nothing for a dimension the plot doesn't give. A site with too
 * little room left still limits, to the least planners take, so no layout
 * is planned on it and the user is told why.
 */
export function buildableLimits(site: Site | undefined): PlotLimits | undefined {
  const plot = site?.plot;
  if (!plot || (!plot.width && !plot.depth)) return undefined;
  const { front, side, rear } = site.setbacks;
  const clamp = (v: number) => Math.min(LIMIT.max, Math.max(LIMIT.min, round(v)));
  return {
    ...(plot.width ? { maxWidth: clamp(plot.width - 2 * side) } : {}),
    ...(plot.depth ? { maxDepth: clamp(plot.depth - front - rear) } : {}),
  };
}

/**
 * Where generated layouts get their size limit: a traced site's largest
 * rectangle less its check band, else the plot, else the old house limits.
 * A traced site with no room left still limits, to the least planners take,
 * so no layout is planned on it and the user is told why.
 */
export function generationPlot(project: { site?: Site; sizing?: { plot?: PlotLimits } }): PlotLimits | undefined {
  if (project.site?.traced) {
    const limits = tracedSite(project.site)?.limits;
    const clamp = (v: number | undefined) => Math.min(LIMIT.max, Math.max(LIMIT.min, round(v ?? 0)));
    return { maxWidth: clamp(limits?.maxWidth), maxDepth: clamp(limits?.maxDepth) };
  }
  return project.site ? limitsForTurn(buildableLimits(project.site), project.site.place?.turn ?? 0) : project.sizing?.plot;
}

/** The room on the plot as a house turned on it measures it: its own width and depth. */
function limitsForTurn(limits: PlotLimits | undefined, turn: number): PlotLimits | undefined {
  if (!limits || !turn) return limits;
  const quarter = Math.round(turn / 90);
  const [w, d] = quarter % 2 ? [limits.maxDepth, limits.maxWidth] : [limits.maxWidth, limits.maxDepth];
  // Askew, a house of the plot's shape has to be smaller to keep its corners in.
  const askew = (Math.abs(turn - quarter * 90) * Math.PI) / 180;
  const [c, s] = [Math.cos(askew), Math.sin(askew)];
  const k = askew && w && d ? Math.min(w / (w * c + d * s), d / (w * s + d * c)) : 1;
  const fit = (v: number) => Math.max(LIMIT.min, Math.floor(v * k * 100) / 100);
  return { ...(w ? { maxWidth: fit(w) } : {}), ...(d ? { maxDepth: fit(d) } : {}) };
}

/** A site to start from, which leaves exactly the room the old house limits did. */
export function siteFromLimits(plot: PlotLimits | undefined, setbacks: Setbacks = DEFAULT_SETBACKS): Site {
  const width = plot?.maxWidth ? round(plot.maxWidth + 2 * setbacks.side) : undefined;
  const depth = plot?.maxDepth ? round(plot.maxDepth + setbacks.front + setbacks.rear) : undefined;
  return { setbacks, ...(width || depth ? { plot: { ...(width ? { width } : {}), ...(depth ? { depth } : {}) } } : {}) };
}

const horizontal = (side: EnvelopeSide) => side === "north" || side === "south";

/** The house's size along the street and from the street back, for a garden side. */
export function houseOnPlot(house: Rect, rear: EnvelopeSide): { width: number; depth: number } {
  const [w, d] = [house.maxX - house.minX, house.maxY - house.minY];
  return horizontal(rear) ? { width: w, depth: d } : { width: d, depth: w };
}

/**
 * The plot in plan coordinates: its street edge the front gap out from the
 * house's street face, its middle across the street in line with the house.
 * A dimension the plot doesn't give is the house's plus its gaps. Null with
 * no plot at all.
 */
export function sitePlot(house: Rect, rear: EnvelopeSide, site: Site | undefined): Rect | null {
  const plot = site?.plot;
  if (!site || !plot || (!plot.width && !plot.depth)) return null;
  const size = houseOnPlot(house, rear);
  const { front, side, rear: back } = site.setbacks;
  const width = plot.width ?? size.width + 2 * side;
  const depth = plot.depth ?? size.depth + front + back;
  const cx = (house.minX + house.maxX) / 2;
  const cy = (house.minY + house.maxY) / 2;
  switch (rear) {
    case "north": {
      const street = house.minY - front;
      return { minX: cx - width / 2, maxX: cx + width / 2, minY: street, maxY: street + depth };
    }
    case "south": {
      const street = house.maxY + front;
      return { minX: cx - width / 2, maxX: cx + width / 2, minY: street - depth, maxY: street };
    }
    case "east": {
      const street = house.minX - front;
      return { minX: street, maxX: street + depth, minY: cy - width / 2, maxY: cy + width / 2 };
    }
    case "west": {
      const street = house.maxX + front;
      return { minX: street - depth, maxX: street, minY: cy - width / 2, maxY: cy + width / 2 };
    }
  }
}

/** How far the plot reaches past the house on each side when there's no plot of its own, m. */
export const GARDEN_MARGIN = { rear: 9, front: 5, side: 4.5 } as const;

/** The plot round a house: the house plus a margin, deepest on the garden side. */
export function gardenPlot(house: Rect, rear: EnvelopeSide, margin: { rear: number; front: number; side: number } = GARDEN_MARGIN): Rect {
  const grow: Record<EnvelopeSide, number> = { north: margin.side, south: margin.side, east: margin.side, west: margin.side };
  grow[rear] = margin.rear;
  grow[OPPOSITE_SIDE[rear]] = margin.front;
  return { minX: house.minX - grow.west, maxX: house.maxX + grow.east, minY: house.minY - grow.south, maxY: house.maxY + grow.north };
}

/** Where the house may go on the plot: the plot less its gaps, in plan coordinates. */
export function buildableRect(plot: Rect, rear: EnvelopeSide, s: Setbacks): Rect {
  switch (rear) {
    case "north":
      return { minX: plot.minX + s.side, maxX: plot.maxX - s.side, minY: plot.minY + s.front, maxY: plot.maxY - s.rear };
    case "south":
      return { minX: plot.minX + s.side, maxX: plot.maxX - s.side, minY: plot.minY + s.rear, maxY: plot.maxY - s.front };
    case "east":
      return { minX: plot.minX + s.front, maxX: plot.maxX - s.rear, minY: plot.minY + s.side, maxY: plot.maxY - s.side };
    case "west":
      return { minX: plot.minX + s.rear, maxX: plot.maxX - s.front, minY: plot.minY + s.side, maxY: plot.maxY - s.side };
  }
}

const m = (v: number) => `${round(v).toFixed(1).replace(/\.0$/, "")} m`;

/** What doesn't fit, in plain words: the house against the room the plot leaves. Empty when it fits. */
export function siteIssues(site: Site | undefined, house: { width: number; depth: number } | null): string[] {
  const plot = site?.plot;
  if (!site || !plot) return [];
  const { front, side, rear } = site.setbacks;
  const width = plot.width !== undefined ? plot.width - 2 * side : undefined;
  const depth = plot.depth !== undefined ? plot.depth - front - rear : undefined;
  const issues: string[] = [];
  if (width !== undefined && width < LIMIT.min) issues.push(width <= 0 ? "The side gaps take the plot's whole width." : `The side gaps leave only ${m(width)} of the plot's width to build on.`);
  else if (house && width !== undefined && house.width > width + 0.005) issues.push(`The house is ${m(house.width)} wide; the plot leaves ${m(width)} between the side gaps.`);
  if (depth !== undefined && depth < LIMIT.min) issues.push(depth <= 0 ? "The front and back gardens take the plot's whole depth." : `The front and back gardens leave only ${m(depth)} of the plot's depth to build on.`);
  else if (house && depth !== undefined && house.depth > depth + 0.005) issues.push(`The house is ${m(house.depth)} deep; the plot leaves ${m(depth)} between the front and back gardens.`);
  return issues;
}

const WINDS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"] as const;

/** A compass bearing in words, to the nearest of eight. */
export function bearingWord(bearing: number): (typeof WINDS)[number] {
  return WINDS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
}

const SIDE_ANGLE: Record<EnvelopeSide, number> = { north: 0, east: 90, south: 180, west: 270 };

/** Which way a side of the plan really faces, once north is set: up the plan is `north` degrees anticlockwise of north. */
export function facing(side: EnvelopeSide, north: number): (typeof WINDS)[number] {
  return bearingWord(SIDE_ANGLE[side] - north);
}

/** A length typed for the site, in metres: a number, undefined when left blank, or "invalid". */
export function parseSiteLength(text: string, min: number, max: number): number | undefined | "invalid" {
  if (!text.trim()) return undefined;
  const v = Number(text.trim().replace(",", "."));
  return Number.isFinite(v) && v >= min && v <= max ? Math.round(v * 100) / 100 : "invalid";
}

/** North turned by a number of steps, kept between 0 and 360. */
export function turnNorth(north: number | undefined, steps: number): number {
  return (((north ?? 0) + steps * NORTH_STEP) % 360 + 360) % 360;
}
