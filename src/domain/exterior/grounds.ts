import { analyzeEnvelope, type EnvelopeEdge, type EnvelopeSide } from "../geometry/envelope";
import { roundToPrecision } from "../geometry/numeric";
import { OPPOSITE_SIDE, SIDE_NORMAL } from "../geometry/outline";
import { overlapArea, rectToPolygon } from "../geometry/polygons";
import type { Rect } from "../geometry/vector";
import type { Ground, GroundKind, Id, Level, NewGround, Opening, PlanDocument, Point2, Window } from "../plan/types";
import type { Site } from "../project/site";
import { DRIVEWAY_SURFACES, GROUND_LABEL, GROUND_LAYER, GROUND_LIMITS, GROUND_STYLE_LABEL, GROUND_STYLE_SIZE, GROUND_STYLES, isStyledGround, PATIO_SURFACES, POOL_SURROUND, type GroundStyle } from "./catalog";
import { elementRect } from "./elementRect";
import { compassSide, rearSideOf, streetSide, type StreetSide } from "./facing";
import { boundsOnPlan, boundsOnPlot, gapsOf, houseSideFacing, layOf, LEAST_GAP, type Gaps, type PlotLay } from "./plotLay";

/**
 * Patios, driveways, detached garages, pools, planting and the rest: the
 * ground they cover, the plot they lie on, what keeps clear of what, and
 * where a new one goes when nobody has said exactly.
 */

type Placed = Pick<Ground, "position" | "facing" | "width" | "depth">;

const upright = (side: EnvelopeSide) => side === "north" || side === "south";

/** The ground one covers. */
export function groundRect({ position: p, facing, width, depth }: Placed): Rect {
  const [w, d] = upright(facing) ? [width / 2, depth / 2] : [depth / 2, width / 2];
  return { minX: p.x - w, maxX: p.x + w, minY: p.y - d, maxY: p.y + d };
}

/** The place and size, facing a side, that cover a rectangle. */
export function groundOver(r: Rect, facing: EnvelopeSide): Placed {
  const [x, y] = [r.maxX - r.minX, r.maxY - r.minY].map((v) => roundToPrecision(v));
  return { position: { x: roundToPrecision((r.minX + r.maxX) / 2), y: roundToPrecision((r.minY + r.maxY) / 2) }, facing, width: upright(facing) ? x : y, depth: upright(facing) ? y : x };
}

export const rectOverlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)) * Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));

export const grownRect = (r: Rect, by: number): Rect => ({ minX: r.minX - by, maxX: r.maxX + by, minY: r.minY - by, maxY: r.maxY + by });

/** What it stands on: a tree's stem, else all of it. */
export function solidRect(g: Ground): Rect {
  const r = groundRect(g);
  if (g.kind !== "tree") return r;
  const [x, y, stem] = [g.position.x, g.position.y, Math.min(0.3, g.width / 6)];
  return { minX: x - stem, maxX: x + stem, minY: y - stem, maxY: y + stem };
}

/** All the ground it takes: with the paving round a pool. */
export const wholeRect = (g: Ground): Rect => (g.kind === "pool" && g.surround !== "none" ? grownRect(groundRect(g), POOL_SURROUND) : groundRect(g));

/** Which sort of its kind it is; undefined for a kind that has only one. */
export const groundStyle = (g: Ground): GroundStyle | undefined => (isStyledGround(g.kind) ? (((g as { style?: GroundStyle }).style ?? GROUND_STYLES[g.kind][0]) as GroundStyle) : undefined);

/** The size to make it when its sort changes: that sort's own, or back to the usual if the last had its own. Undefined keeps the size it has. */
export function styleSize(kind: GroundKind, from: GroundStyle | undefined, to: GroundStyle): { width: number; depth: number } | undefined {
  const { width, depth } = GROUND_LIMITS[kind];
  return GROUND_STYLE_SIZE[to] ?? (from && GROUND_STYLE_SIZE[from] ? { width: width.default, depth: depth.default } : undefined);
}

/** That sort, in words: "Palm", "L-shaped". */
export const groundStyleName = (g: Ground): string | undefined => (isStyledGround(g.kind) ? (GROUND_STYLE_LABEL[g.kind] as Record<string, string>)[groundStyle(g)!] : undefined);

/** Whether two things in the garden can't be where they are together. */
export function groundsClash(a: Ground, b: Ground): boolean {
  const [p, q] = [GROUND_LAYER[a.kind], GROUND_LAYER[b.kind]];
  if (p === "paving" || q === "paving" || p === "edge" || q === "edge") return false;
  // A pergola goes over a hot tub or a table, but not through a tree.
  const under = (g: Ground) => GROUND_LAYER[g.kind] === "standing" && g.kind !== "tree";
  if ((p === "shelter" && under(b)) || (q === "shelter" && under(a))) return false;
  return rectOverlap(solidRect(a), solidRect(b)) > 1e-3;
}

export const groundsOf = (level: Level): Ground[] => Object.values(level.grounds ?? {});

/** What it's laid in: its own surface, else the usual one. Nothing for a garage. */
export const groundSurface = (g: Ground) => (g.kind === "patio" ? (g.surface ?? PATIO_SURFACES[0]) : g.kind === "driveway" ? (g.surface ?? DRIVEWAY_SURFACES[0]) : null);

/** Hedge, and a little lawn, left past what stands in a garden made up round the house. */
const PAST = 1.2;
/** Between the house and a garage beside it. */
const GAP = 0.8;
/** A corner of the house may stand this far across the way to a garage. */
const IN_THE_WAY = 0.3;
/** The hedge on the boundary, which only a drive goes through. */
const HEDGE = 0.7;

/**
 * The plot round the house: the site's own, or one made up from the house's
 * size, which reaches out to take in what's in the garden. A driveway may
 * run right to the street, so it only counts sideways and to the back.
 */
export function plotRound(level: Level, site: Site | undefined): PlotRound | null {
  const lay = layOf(level, site);
  if (!lay) return null;
  if (!lay.given) {
    const { plot, rear } = lay;
    const front = OPPOSITE_SIDE[rear];
    for (const g of groundsOf(level)) {
      const r = boundsOnPlot(lay, wholeRect(g));
      // A drive that ran to the street before the house was turned doesn't push the plot out.
      if (g.kind === "driveway" && lay.turn) continue;
      // A wall or gate stands on the edge of the plot, and doesn't push it out.
      const past = (side: EnvelopeSide) => ((side === front && g.kind === "driveway") || GROUND_LAYER[g.kind] === "edge" ? 0 : PAST);
      plot.minX = Math.min(plot.minX, r.minX - past("west"));
      plot.maxX = Math.max(plot.maxX, r.maxX + past("east"));
      plot.minY = Math.min(plot.minY, r.minY - past("south"));
      plot.maxY = Math.max(plot.maxY, r.maxY + past("north"));
    }
    // Askew, what stands square to the house can't run along the edge.
    if (lay.turn % 90 === 0) keepToWalls(lay, level);
  }
  return { plot: boundsOnPlan(lay, lay.plot), given: lay.given, lay, street: houseSideFacing(lay, "front") };
}

export interface PlotRound {
  /** The plot on the plan: its bounds, where it lies askew. */
  plot: Rect;
  given: boolean;
  /** How it lies, with the plot in its own directions. */
  lay: PlotLay;
  /** The side of the house the street is on, or most nearly. */
  street: EnvelopeSide;
}

/** Whether something on the plan stands on the plot, this far in from its edges. */
export function onPlot({ lay }: PlotRound, r: Rect, inside = 0): boolean {
  const b = boundsOnPlot(lay, r);
  return b.minX >= lay.plot.minX + inside && b.maxX <= lay.plot.maxX - inside && b.minY >= lay.plot.minY + inside && b.maxY <= lay.plot.maxY - inside;
}

/** The least each edge of the plot can stand from the house, for what's in the garden to stay on it. A driveway is laid to wherever the street is, so it doesn't count. */
export function leastGaps(level: Level, lay: PlotLay): Gaps {
  const plot = groundsOf(level)
    .filter((g) => g.kind !== "driveway")
    .map((g) => ({ r: boundsOnPlot(lay, wholeRect(g)), past: GROUND_LAYER[g.kind] === "edge" ? 0 : PAST }))
    .reduce((a, { r, past }) => ({ minX: Math.min(a.minX, r.minX - past), maxX: Math.max(a.maxX, r.maxX + past), minY: Math.min(a.minY, r.minY - past), maxY: Math.max(a.maxY, r.maxY + past) }), {
      minX: lay.house.minX - LEAST_GAP,
      maxX: lay.house.maxX + LEAST_GAP,
      minY: lay.house.minY - LEAST_GAP,
      maxY: lay.house.maxY + LEAST_GAP,
    });
  return gapsOf({ ...lay, plot });
}

/** How near the edge of a made-up plot a wall or gates stand to be on it, m. */
const ON_EDGE = 4;

/** Walls and gates put along the edge of a made-up plot say where it is: nothing planted inside them later pushes the hedge out in front. */
function keepToWalls(lay: PlotLay, level: Level) {
  const { plot } = lay;
  const all = groundsOf(level);
  const walls = all.filter((g) => GROUND_LAYER[g.kind] === "edge").map((g) => boundsOnPlot(lay, groundRect(g)));
  if (!walls.length) return;
  const rest = all.filter((g) => GROUND_LAYER[g.kind] !== "edge" && g.kind !== "driveway").map((g) => boundsOnPlot(lay, g.kind === "tree" ? solidRect(g) : wholeRect(g)));
  const [wide, tall] = [walls.filter((r) => r.maxX - r.minX > r.maxY - r.minY), walls.filter((r) => r.maxX - r.minX <= r.maxY - r.minY)];
  const settle = (side: "minX" | "maxX" | "minY" | "maxY", on: Rect[]) => {
    if (!on.length) return;
    const outer = side.startsWith("min") ? Math.min(...on.map((r) => r[side])) : Math.max(...on.map((r) => r[side]));
    const beyond = rest.some((r) => (side.startsWith("min") ? r[side] < outer : r[side] > outer));
    if (!beyond && Math.abs(plot[side] - outer) < ON_EDGE) plot[side] = outer;
  };
  settle("minY", wide);
  settle("maxY", wide);
  settle("minX", tall);
  settle("maxX", tall);
}

/** The ground under every balcony of the house. */
export const balconiesOf = (document: PlanDocument): Rect[] => document.levels.flatMap((l) => Object.values(l.elements ?? {}).flatMap((e) => (e.kind === "balcony" ? (elementRect(l, e) ?? []) : [])));

/** Which part of a side, as seen from outside facing it. */
export type AlongSide = "left" | "centre" | "right";

export interface GroundAsk {
  side?: StreetSide;
  at?: AlongSide;
  width?: number;
  depth?: number;
  /** Which sort, for what comes in several. */
  style?: GroundStyle;
  site?: Site;
  /** What a garage has to stand clear of besides what's on the ground: see `balconiesOf`. */
  avoid?: Rect[];
  /** Leave this one out of what's in the way: it's the one being moved. */
  moving?: Id;
}

/** A side of the house in its own directions: `u` along it from left to right as seen from outside, `v` out from it. */
export function sideFrame(side: EnvelopeSide) {
  const out = SIDE_NORMAL[side];
  const along = { x: -out.y || 0, y: out.x || 0 };
  const span = (r: Rect) => {
    const corners = [{ x: r.minX, y: r.minY }, { x: r.maxX, y: r.maxY }];
    const us = corners.map((p) => p.x * along.x + p.y * along.y);
    const vs = corners.map((p) => p.x * out.x + p.y * out.y);
    return { u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) };
  };
  const at = (u: number, v: number): Point2 => ({ x: along.x * u + out.x * v, y: along.y * u + out.y * v });
  const rect = (u0: number, u1: number, v0: number, v1: number): Rect => {
    const [a, b] = [at(u0, v0), at(u1, v1)];
    return { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) };
  };
  return { span, rect };
}

/** Where a door or window is along the side its wall faces. */
function doorSpan(level: Level, edge: EnvelopeEdge, o: Opening, frame: ReturnType<typeof sideFrame>): { u0: number; u1: number } {
  const { start, end, length } = edge.axis;
  const at = (s: number) => ({ x: start.x + ((end.x - start.x) * s) / length, y: start.y + ((end.y - start.y) * s) / length });
  const [a, b] = [at(o.offset), at(o.offset + o.width)];
  return frame.span({ minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) });
}

/** Nearer than this in front of a window, a garage takes its light and view, m. */
const CLOSE = 2;

/** The windows something standing on the ground is right in front of, and how far off it is. */
export function windowsFaced(level: Level, r: Rect): Array<{ window: Window; gap: number }> {
  const env = analyzeEnvelope(level);
  if (!env.ok) return [];
  return env.info.edges.flatMap((edge) => {
    const frame = sideFrame(edge.facing);
    const [wall, it] = [frame.span(edgeRect(edge)), frame.span(r)];
    const gap = it.v0 - wall.v1;
    if (gap < -1e-6 || gap >= CLOSE) return [];
    return Object.values(level.openings).flatMap((o) => {
      if (o.kind !== "window" || o.wallId !== edge.wallId) return [];
      const { u0, u1 } = doorSpan(level, edge, o, frame);
      return Math.min(u1, it.u1) - Math.max(u0, it.u0) > 0.1 ? [{ window: o, gap: Math.max(0, gap) }] : [];
    });
  });
}

/** Where garages open onto the street with nothing of the house in the way: those standing on their own, then those built on. Along the front of the house from the left, and how far out. */
export function garageFronts(level: Level, except?: Id, front: EnvelopeSide = OPPOSITE_SIDE[rearSideOf(level)]): Array<{ u0: number; u1: number; v1: number }> {
  const env = analyzeEnvelope(level);
  if (!env.ok) return [];
  const frame = sideFrame(front);
  const street = frame.span(env.info.outsideRect).v1;
  const house = { outer: env.info.outsideRing, holes: [] };
  const open = (f: { u0: number; u1: number; v1: number }) => f.v1 >= street - IN_THE_WAY || overlapArea(rectToPolygon(frame.rect(f.u0 + IN_THE_WAY, f.u1 - IN_THE_WAY, f.v1 + 0.01, street)), house) < 0.05;
  return [
    ...groundsOf(level).filter((g) => g.kind === "garage" && g.id !== except && g.facing === front).map((g) => frame.span(groundRect(g))),
    ...env.info.edges
      .filter((e) => e.facing === front)
      .flatMap((e) => Object.values(level.openings).filter((o) => o.wallId === e.wallId && o.kind === "door" && o.garage).map((o) => ({ ...doorSpan(level, e, o, frame), v1: frame.span(edgeRect(e)).v1 }))),
  ].filter(open);
}

const clamp = (v: number, { min, max }: { min: number; max: number }) => Math.min(Math.max(v, min), max);

/**
 * Where a new patio, driveway or garage goes: a patio against the back of
 * the house by its garden doors, a driveway from the street to a garage or
 * beside the house, and a garage beside the house facing the street. A side
 * asked for is kept to; words when there's no room.
 */
export function placeGround(level: Level, kind: GroundKind, ask: GroundAsk = {}): NewGround | string {
  const env = analyzeEnvelope(level);
  const round = plotRound(level, ask.site);
  if (!env.ok || !round) return "The house needs a closed outline first.";
  const others = groundsOf(level).filter((g) => g.id !== ask.moving);
  const limits = GROUND_LIMITS[kind];
  const width = clamp(ask.width ?? limits.width.default, limits.width);
  const site: Around = { env: env.info, plot: round.plot, given: round.given, others, rear: rearSideOf(level), round };
  if (kind === "patio") return { kind, ...placePatio(level, site, ask, width) };
  // Garages and drives go by the street, whichever side of the house it's on.
  const byStreet: Around = { ...site, rear: OPPOSITE_SIDE[round.street] };
  const asked: GroundAsk = ask.side ? { ...ask, side: streetSide(compassSide(ask.side, site.rear), byStreet.rear) } : ask;
  if (kind === "garage") {
    const spot = placeGarage(level, byStreet, asked, width);
    return spot ? { kind, ...spot, roof: "gabled" } : `There's no room${ask.side ? ` at the ${ask.side}` : ""} on the plot for a garage ${width.toFixed(1)} m wide.`;
  }
  if (kind !== "driveway") return placeThing(level, kind, byStreet, asked);
  const spot = placeDrive(level, byStreet, asked, width);
  return spot ? { kind, ...spot } : "There's no room between the house and the street for a driveway.";
}

interface Around {
  env: Extract<ReturnType<typeof analyzeEnvelope>, { ok: true }>["info"];
  plot: Rect;
  given: boolean;
  others: Ground[];
  rear: EnvelopeSide;
  round: PlotRound;
}

function placePatio(level: Level, around: Around, ask: GroundAsk, width: number): Placed {
  const side = compassSide(ask.side ?? "back", around.rear);
  const frame = sideFrame(side);
  const edges = around.env.edges.filter((e) => e.facing === side);
  const doors = edges.flatMap((edge) => Object.values(level.openings).filter((o) => o.wallId === edge.wallId && o.kind === "door" && !o.garage).map((o) => ({ edge, ...doorSpan(level, edge, o, frame), width: o.width })));
  const longest = [...edges].sort((a, b) => b.outside.length - a.outside.length)[0];
  const door = doors.sort((a, b) => b.width - a.width)[0];
  const whole = frame.span(around.env.outsideRect);
  // A drawn house can come to a point on a side, with no wall facing it: the patio goes beyond the point.
  const facing = door?.edge ?? longest;
  const face = facing ? frame.span(edgeRect(facing)) : whole;
  const run = ask.at ? whole : face;
  const u =
    ask.at === "left" ? run.u0 : ask.at === "right" ? run.u1 - width : door && !ask.at ? clamp((door.u0 + door.u1) / 2 - width / 2, { min: face.u0, max: Math.max(face.u0, face.u1 - width) }) : (run.u0 + run.u1 - width) / 2;
  // Against the farthest-out wall it reaches along, so none of it is under the house.
  const behind = edges.map((e) => frame.span(edgeRect(e))).filter((s) => s.u1 > u + 0.01 && s.u0 < u + width - 0.01);
  const v = behind.length ? Math.max(...behind.map((s) => s.v1)) : face.v1;
  const room = frame.span(around.plot).v1 - v - HEDGE - 0.3;
  const { min, max, default: usual } = GROUND_LIMITS.patio.depth;
  const depth = ask.depth ? clamp(ask.depth, { min, max }) : Math.max(min, Math.min(usual, room));
  // Clear of any other patio on that side, by stepping along or, failing that, out.
  const taken = around.others.filter((g) => g.kind === "patio" || GROUND_LAYER[g.kind] === "building").map(groundRect);
  const clear = (r: Rect) => taken.every((t) => rectOverlap(t, r) < 1e-3);
  for (let step = 0; step <= whole.u1 - whole.u0; step += 0.25) {
    for (const s of [u + step, u - step]) {
      if (s < whole.u0 - 1e-6 || s + width > Math.max(whole.u1, whole.u0 + width) + 1e-6) continue;
      const r = frame.rect(s, s + width, v, v + depth);
      if (clear(r)) return groundOver(r, side);
    }
  }
  const beyond = Math.max(v, ...taken.map((t) => frame.span(t)).filter((t) => t.u1 > u && t.u0 < u + width).map((t) => t.v1));
  return groundOver(frame.rect(u, u + width, beyond, beyond + depth), side);
}

const edgeRect = (e: EnvelopeEdge): Rect => ({ minX: Math.min(e.outside.start.x, e.outside.end.x), maxX: Math.max(e.outside.start.x, e.outside.end.x), minY: Math.min(e.outside.start.y, e.outside.end.y), maxY: Math.max(e.outside.start.y, e.outside.end.y) });

function placeGarage(level: Level, around: Around, ask: GroundAsk, width: number): Placed | null {
  const front = OPPOSITE_SIDE[around.rear];
  const frame = sideFrame(front);
  const h = frame.span(around.env.outsideRect);
  const p = frame.span(around.plot);
  const depth = clamp(ask.depth ?? GROUND_LIMITS.garage.depth.default, GROUND_LIMITS.garage.depth);
  const house = { outer: around.env.outsideRing, holes: [] };
  const taken = [...around.others.filter((g) => g.kind !== "driveway" && GROUND_LAYER[g.kind] !== "edge").map(solidRect), ...Object.values(level.elements ?? {}).flatMap((e) => elementRect(level, e) ?? []), ...(ask.avoid ?? [])];
  const fits = (r: Rect) => {
    const s = frame.span(r);
    if (around.given && (s.u0 < p.u0 + HEDGE || s.u1 > p.u1 - HEDGE || s.v0 < p.v0 + HEDGE || s.v1 > p.v1 - HEDGE)) return false;
    if (around.round.lay.turn % 90 && !onPlot(around.round, r, HEDGE)) return false;
    return overlapArea(rectToPolygon(r), house) < 1e-3 && taken.every((t) => rectOverlap(t, r) < 1e-3);
  };
  // Set back a little from the front of the house, or farther where something's in the way.
  const beside = (right: boolean) => [0.6, 2, 4, 6, 8].map((back) => (right ? [h.u1 + GAP, h.v1 - back] : [h.u0 - GAP - width, h.v1 - back]));
  const row = (v: number) => {
    const spots = { left: h.u0, centre: (h.u0 + h.u1 - width) / 2, right: h.u1 - width };
    const order: AlongSide[] = ask.at ? [ask.at] : ["right", "left", "centre"];
    return order.map((k) => [spots[k], v]);
  };
  const drive = around.others.find((g) => g.kind === "driveway");
  // At the end of a driveway that's already there, on whichever side of the house it runs.
  const leftFirst = !!drive && frame.span(groundRect(drive)).u1 < (h.u0 + h.u1) / 2;
  const spots: Record<StreetSide, number[][]> = {
    right: beside(true),
    left: beside(false),
    front: row(Math.min(p.v1 - 1, h.v1 + 1 + depth)),
    back: row(h.v0 - 3),
  };
  const sides: StreetSide[] = ask.side ? [ask.side] : [...(leftFirst ? (["left", "right"] as const) : (["right", "left"] as const)), "back", "front"];
  // Beside the house, clear of its windows if it can be: at the end of the drive where there's one, else on either side.
  const flanks = sides.filter((s) => s === "left" || s === "right").slice(0, drive ? 1 : 2);
  for (const [among, clearOfWindows] of [[flanks, true], [sides, false]] as const)
    for (const side of among)
      for (const [u, v] of spots[side]) {
        const r = frame.rect(u, u + width, v - depth, v);
        if (fits(r) && !(clearOfWindows && windowsFaced(level, r).length)) return groundOver(r, front);
      }
  return null;
}

function placeDrive(level: Level, around: Around, ask: GroundAsk, width: number): Placed | null {
  const front = OPPOSITE_SIDE[around.rear];
  const frame = sideFrame(front);
  const h = frame.span(around.env.outsideRect);
  const street = frame.span(around.plot).v1;
  const { min, max } = GROUND_LIMITS.driveway.depth;
  const lane = (u0: number, wide: number, from: number): Placed | null => {
    const depth = clamp(ask.depth ?? street - from, { min, max });
    return street - from < min - 1e-6 && !ask.depth ? null : groundOver(frame.rect(u0, u0 + wide, street - depth, street), front);
  };
  const drives = around.others.filter((g) => g.kind === "driveway").map((g) => frame.span(groundRect(g)));
  const free = (u0: number, wide: number) => drives.every((d) => d.u1 < u0 + 0.05 || d.u0 > u0 + wide - 0.05);
  if (!ask.side && !ask.at) {
    // To a garage that has none yet: one standing on its own, then one built on.
    for (const d of garageFronts(level, ask.moving, front)) {
      const wide = clamp(Math.max(ask.width ?? 0, d.u1 - d.u0), GROUND_LIMITS.driveway.width);
      const u0 = (d.u0 + d.u1 - wide) / 2;
      const made = free(u0, wide) ? lane(u0, wide, d.v1) : null;
      if (made) return made;
    }
  }
  // Beside the house where there's a car's length to park clear of the windows, else across its front.
  const sideRoom = { left: h.u0 - frame.span(around.plot).u0 - HEDGE, right: frame.span(around.plot).u1 - HEDGE - h.u1 };
  const beside = (s: "left" | "right") => {
    if (around.given && sideRoom[s] < width + 0.2) return null;
    // In line with where a garage would stand, so one added later is at the end of it.
    const inLine = GAP + GROUND_LIMITS.garage.width.default / 2 - width / 2;
    const off = inLine > 0.3 && (!around.given || sideRoom[s] >= inLine + width) ? inLine : 0.3;
    return lane(s === "right" ? h.u1 + off : h.u0 - off - width, width, h.v1 - 5);
  };
  const across = (at: AlongSide) => lane(at === "left" ? h.u0 : at === "right" ? h.u1 - width : (h.u0 + h.u1 - width) / 2, width, h.v1);
  const sides = ask.side === "left" || ask.side === "right" ? [ask.side] : ask.side || ask.at ? [] : (["right", "left"] as const);
  const tries = [...sides.map((s) => () => beside(s)), ...(ask.at ? [ask.at] : ask.side === "left" || ask.side === "right" ? [ask.side] : (["right", "left", "centre"] as const)).map((a) => () => across(a))];
  for (const attempt of tries) {
    const made = attempt();
    if (made && free(frame.span(groundRect(made)).u0, width)) return made;
  }
  return null;
}

/**
 * Ways to make one another size where it stands, the likeliest first: a
 * patio keeps the edge against the house, a driveway or garage its front,
 * and it grows from its middle, else to one side.
 */
export function resizeGround(g: Ground, width: number, depth: number): Placed[] {
  const out = SIDE_NORMAL[g.facing];
  const along = { x: -out.y || 0, y: out.x || 0 };
  const forward = ((g.kind === "patio" ? 1 : -1) * (depth - g.depth)) / 2;
  const aside = (width - g.width) / 2;
  return (aside ? [0, aside, -aside] : [0]).map((u) => ({
    position: { x: roundToPrecision(g.position.x + out.x * forward + along.x * u), y: roundToPrecision(g.position.y + out.y * forward + along.y * u) },
    facing: g.facing,
    width: roundToPrecision(width),
    depth: roundToPrecision(depth),
  }));
}

/** Ways to make one the size its new sort is made, the nearest the house first, so shrinking a court doesn't leave it at the far end of the garden. */
export function restyleGround(level: Level, g: Ground, size: { width: number; depth: number }): Placed[] {
  const env = analyzeEnvelope(level);
  const out = SIDE_NORMAL[g.facing];
  const along = { x: -out.y || 0, y: out.x || 0 };
  const [u, v] = [(size.width - g.width) / 2, (size.depth - g.depth) / 2];
  const ways = [-1, 0, 1].flatMap((a) => [-1, 0, 1].map((b): Placed => ({ position: { x: roundToPrecision(g.position.x + along.x * u * a + out.x * v * b), y: roundToPrecision(g.position.y + along.y * u * a + out.y * v * b) }, facing: g.facing, ...size })));
  if (!env.ok) return ways;
  const { minX, maxX, minY, maxY } = env.info.outsideRect;
  const from = (p: Point2) => Math.hypot(p.x - (minX + maxX) / 2, p.y - (minY + maxY) / 2);
  return ways.sort((a, b) => from(a.position) - from(b.position));
}

type Thing = Exclude<GroundKind, "patio" | "driveway" | "garage">;

/** Where each usually goes: the sides to try, how far out from the house, where along it, and which way it looks. */
const USUAL: Record<Thing, { sides: readonly StreetSide[]; out: number; at: AlongSide; looks: "out" | "in" | "street"; clear?: boolean }> = {
  // Past where a terrace would be.
  pool: { sides: ["back", "right", "left"], out: 3.6 + POOL_SURROUND, at: "centre", looks: "out", clear: true },
  hot_tub: { sides: ["back", "right", "left"], out: 0.8, at: "right", looks: "out" },
  garden_room: { sides: ["back", "right", "left"], out: 7, at: "right", looks: "in", clear: true },
  pergola: { sides: ["back", "right", "left"], out: 0.05, at: "centre", looks: "out" },
  carport: { sides: ["right", "left", "front"], out: 0.4, at: "centre", looks: "street" },
  outdoor_kitchen: { sides: ["back", "right", "left"], out: 2.4, at: "left", looks: "in" },
  fire_pit: { sides: ["back", "right", "left"], out: 5, at: "left", looks: "out", clear: true },
  fountain: { sides: ["front", "back"], out: 2.6, at: "left", looks: "out", clear: true },
  court: { sides: ["back", "right", "left"], out: 6, at: "centre", looks: "out", clear: true },
  tree: { sides: ["front", "back", "left", "right"], out: 2.4, at: "right", looks: "out", clear: true },
  flower_bed: { sides: ["front", "back", "left", "right"], out: 0.6, at: "left", looks: "out", clear: true },
  garden_wall: { sides: ["front"], out: 0, at: "left", looks: "street" },
  gates: { sides: ["front"], out: 0, at: "centre", looks: "street" },
};

/** Which way a new one faces on a side of the house. */
export function facingOn(kind: GroundKind, side: EnvelopeSide, rear: EnvelopeSide): EnvelopeSide {
  if (kind === "patio" || GROUND_LAYER[kind] === "edge") return side;
  if (kind === "driveway" || kind === "garage") return OPPOSITE_SIDE[rear];
  const { looks } = USUAL[kind];
  return looks === "street" ? OPPOSITE_SIDE[rear] : looks === "in" ? OPPOSITE_SIDE[side] : side;
}

/** The ground just outside each door, which nothing should stand on, and the way to the front one. */
function doorways(level: Level, around: Around): Rect[] {
  const front = OPPOSITE_SIDE[around.rear];
  return around.env.edges.flatMap((edge) => {
    const frame = sideFrame(edge.facing);
    const v = frame.span(edgeRect(edge)).v1;
    return Object.values(level.openings).flatMap((o) => {
      if (o.kind !== "door" || o.wallId !== edge.wallId) return [];
      const { u0, u1 } = doorSpan(level, edge, o, frame);
      return [frame.rect(u0 - 0.1, u1 + 0.1, v, edge.facing === front ? Math.max(v + 1.2, frame.span(around.plot).v1) : v + 1.2)];
    });
  });
}

/** Anything but a patio, driveway or garage: as near as it can be to where one usually goes, clear of the house, its doors and what's there. */
function placeThing(level: Level, kind: Thing, around: Around, ask: GroundAsk): NewGround | string {
  const usual = USUAL[kind];
  const size = GROUND_STYLE_SIZE[ask.style ?? (GROUND_STYLES[kind][0] as GroundStyle)];
  const limits = GROUND_LIMITS[kind];
  const [width, depth] = [clamp(ask.width ?? size?.width ?? limits.width.default, limits.width), clamp(ask.depth ?? size?.depth ?? limits.depth.default, limits.depth)];
  const front = OPPOSITE_SIDE[around.rear];
  const edge = GROUND_LAYER[kind] === "edge";
  const house = { outer: around.env.outsideRing, holes: [] };
  const paving = around.others.filter((g) => GROUND_LAYER[g.kind] === "paving").map(groundRect);
  const doors = edge || kind === "pergola" ? [] : doorways(level, around);
  const hanging = [...Object.values(level.elements ?? {}).flatMap((e) => elementRect(level, e) ?? []), ...(ask.avoid ?? [])];
  const askew = around.round.lay.turn % 90 !== 0;
  const base = { ...(ask.style && ask.style !== GROUND_STYLES[kind][0] ? { style: ask.style } : {}), ...(kind === "garden_room" || kind === "carport" ? { roof: "flat" as const } : {}) };
  const make = (placed: Placed) => ({ kind, ...base, ...placed }) as NewGround;
  const fits = (g: NewGround): boolean => {
    const whole = wholeRect(g as Ground);
    if (around.given && !edge && (whole.minX < around.plot.minX + HEDGE || whole.maxX > around.plot.maxX - HEDGE || whole.minY < around.plot.minY + HEDGE || whole.maxY > around.plot.maxY - HEDGE)) return false;
    if (askew && !edge && !onPlot(around.round, whole, HEDGE)) return false;
    const solid = groundRect(g);
    return (
      overlapArea(rectToPolygon(solid), house) < 1e-3 &&
      hanging.every((r) => rectOverlap(r, solid) < 1e-3) &&
      doors.every((r) => rectOverlap(r, solid) < 1e-3) &&
      (!usual.clear || paving.every((r) => rectOverlap(r, solid) < 1e-3)) &&
      around.others.every((o) => !groundsClash({ ...g, id: "new" } as Ground, o) && (GROUND_LAYER[o.kind] === "paving" || kind === "pergola" || o.kind === "pergola" || rectOverlap(wholeRect(o), solid) < 1e-3 || edge || GROUND_LAYER[o.kind] === "edge"))
    );
  };
  // What goes behind the house goes where the garden is, when that's to one side of it.
  const { lay } = around.round;
  const garden = streetSide(houseSideFacing(lay, lay.garden), around.rear);
  const sides = ask.side ? [ask.side] : usual.sides[0] === "back" && !edge ? [garden, ...usual.sides.filter((s) => s !== garden)] : usual.sides;
  for (const street of sides) {
    const side = compassSide(street, around.rear);
    const frame = sideFrame(side);
    const [h, p] = [frame.span(around.env.outsideRect), frame.span(around.plot)];
    // Walls and gates run along the boundary they're on.
    const facing = edge || usual.looks === "out" ? side : usual.looks === "in" ? OPPOSITE_SIDE[side] : front;
    // A side of the house that isn't the one it looks out from turns it a quarter.
    const [across, out] = upright(facing) === upright(side) ? [width, depth] : [depth, width];
    const at = ask.at ?? usual.at;
    if (edge) {
      // On the boundary: gates over the way in, walls from a corner of the plot.
      const drive = around.others.filter((g) => g.kind === "driveway").map((g) => frame.span(groundRect(g)))[0];
      const wide = kind === "gates" && drive && !ask.width ? clamp(drive.u1 - drive.u0 + 0.8, limits.width) : across;
      const mid = kind === "gates" && drive && !ask.at ? (drive.u0 + drive.u1) / 2 : at === "left" ? p.u0 + wide / 2 : at === "right" ? p.u1 - wide / 2 : (p.u0 + p.u1) / 2;
      const taken = around.others.filter((g) => GROUND_LAYER[g.kind] === "edge").map((g) => frame.span(groundRect(g)));
      for (let step = 0; step < p.u1 - p.u0; step += 0.25)
        for (const m of [mid + step, mid - step]) {
          const [u0, u1] = [m - wide / 2, m + wide / 2];
          if (u0 < p.u0 - 0.01 || u1 > p.u1 + 0.01 || taken.some((t) => t.v1 > p.v1 - 1 && Math.min(t.u1, u1) - Math.max(t.u0, u0) > 0.05)) continue;
          // On a boundary that runs askew, as near it as it goes.
          let v1 = p.v1;
          while (askew && v1 > h.v1 + out && !onPlot(around.round, frame.rect(u0, u1, v1 - out, v1))) v1 -= 0.25;
          return make(groundOver(frame.rect(u0, u1, v1 - out, v1), facing));
        }
      continue;
    }
    const u = at === "left" ? h.u0 : at === "right" ? h.u1 - across : (h.u0 + h.u1 - across) / 2;
    const reach = Math.max(h.u1 - h.u0, across) + 12;
    // Along first, then further out, by how far each is from the usual spot.
    const steps: Array<[number, number]> = [];
    for (let v = 0; v <= 14; v += 0.5) for (let s = 0; s <= reach; s += 0.5) steps.push([s, v], [-s, v]);
    steps.sort((a, b) => Math.abs(a[0]) + a[1] * 1.6 - Math.abs(b[0]) - b[1] * 1.6);
    // Nearer the house too, on a plot too tight for the usual gap.
    for (let v = 0.5; v < usual.out - 0.5; v += 0.5) for (let s = 0; s <= reach; s += 0.5) steps.push([s, -v], [-s, -v]);
    for (const [s, v] of steps) {
      const ground = make(groundOver(frame.rect(u + s, u + s + across, h.v1 + usual.out + v, h.v1 + usual.out + v + out), facing));
      if (fits(ground)) return ground;
    }
  }
  return `There's no room${ask.side ? ` at the ${ask.side}` : ""} on the plot for a ${GROUND_LABEL[kind].toLowerCase()} ${width.toFixed(1)} × ${depth.toFixed(1)} m. Try a smaller one.`;
}

/** Which side of the house something in the garden is on. */
export function sideOfGround(level: Level, g: Pick<Ground, "position">): EnvelopeSide {
  const env = analyzeEnvelope(level);
  if (!env.ok) return "south";
  const h = env.info.outsideRect;
  const past: Array<[EnvelopeSide, number]> = [["north", g.position.y - h.maxY], ["south", h.minY - g.position.y], ["east", g.position.x - h.maxX], ["west", h.minX - g.position.x]];
  return past.sort((a, b) => b[1] - a[1])[0][0];
}
