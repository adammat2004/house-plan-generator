import { analyzeEnvelope, type EnvelopeEdge, type EnvelopeSide } from "../geometry/envelope";
import { roundToPrecision } from "../geometry/numeric";
import { OPPOSITE_SIDE, SIDE_NORMAL } from "../geometry/outline";
import { overlapArea, rectToPolygon } from "../geometry/polygons";
import type { Rect } from "../geometry/vector";
import type { Ground, GroundKind, Id, Level, NewGround, Opening, PlanDocument, Point2, Window } from "../plan/types";
import type { Site } from "../project/site";
import { DRIVEWAY_SURFACES, GROUND_LIMITS, PATIO_SURFACES } from "./catalog";
import { elementRect } from "./elementRect";
import { compassSide, rearSideOf, streetSide, type StreetSide } from "./facing";
import { boundsOnPlan, boundsOnPlot, gapsOf, houseSideFacing, layOf, LEAST_GAP, type Gaps, type PlotLay } from "./plotLay";

/**
 * Patios, driveways and detached garages: the ground they cover, the plot
 * they lie on, and where a new one goes when nobody has said exactly.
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
      const r = boundsOnPlot(lay, groundRect(g));
      // A drive that ran to the street before the house was turned doesn't push the plot out.
      if (g.kind === "driveway" && lay.turn) continue;
      const past = (side: EnvelopeSide) => (side === front && g.kind === "driveway" ? 0 : PAST);
      plot.minX = Math.min(plot.minX, r.minX - past("west"));
      plot.maxX = Math.max(plot.maxX, r.maxX + past("east"));
      plot.minY = Math.min(plot.minY, r.minY - past("south"));
      plot.maxY = Math.max(plot.maxY, r.maxY + past("north"));
    }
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
    .map((g) => boundsOnPlot(lay, groundRect(g)))
    .reduce((a, r) => ({ minX: Math.min(a.minX, r.minX - PAST), maxX: Math.max(a.maxX, r.maxX + PAST), minY: Math.min(a.minY, r.minY - PAST), maxY: Math.max(a.maxY, r.maxY + PAST) }), {
      minX: lay.house.minX - LEAST_GAP,
      maxX: lay.house.maxX + LEAST_GAP,
      minY: lay.house.minY - LEAST_GAP,
      maxY: lay.house.maxY + LEAST_GAP,
    });
  return gapsOf({ ...lay, plot });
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
  // A side of the house always has a wall facing it.
  const door = doors.sort((a, b) => b.width - a.width)[0];
  const face = frame.span(edgeRect(door?.edge ?? longest));
  const whole = frame.span(around.env.outsideRect);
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
  const taken = around.others.filter((g) => g.kind !== "driveway").map(groundRect);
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
  const taken = [...around.others.filter((g) => g.kind !== "driveway").map(groundRect), ...Object.values(level.elements ?? {}).flatMap((e) => elementRect(level, e) ?? []), ...(ask.avoid ?? [])];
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

/** Which side of the house something in the garden is on. */
export function sideOfGround(level: Level, g: Pick<Ground, "position">): EnvelopeSide {
  const env = analyzeEnvelope(level);
  if (!env.ok) return "south";
  const h = env.info.outsideRect;
  const past: Array<[EnvelopeSide, number]> = [["north", g.position.y - h.maxY], ["south", h.minY - g.position.y], ["east", g.position.x - h.maxX], ["west", h.minX - g.position.x]];
  return past.sort((a, b) => b[1] - a[1])[0][0];
}
