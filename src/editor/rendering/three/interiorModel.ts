import { backDirection, furnitureRect, rectOverlapArea, toPlan } from "@/domain/furniture/geometry";
import { mountOf, takesRoom } from "@/domain/furniture/catalog";
import { heights, supportOf } from "@/domain/furniture/mounts";
import { assetForItem, footOf } from "../assets/manifest";
import { furnitureInRoom, roomContext, type RoomEdge } from "@/domain/furniture/layout";
import { deriveLevelGeometry } from "@/domain/geometry/derive";
import { extensionParts } from "@/domain/exterior/extensions";
import { intersection, pointInPolygon, type MultiPolygon } from "@/domain/geometry/polygons";
import type { Rect } from "@/domain/geometry/vector";
import { pointAtParam } from "@/domain/geometry/walls";
import { itemRoomStyles } from "@/domain/interior/itemStyles";
import { DEFAULT_INTERIOR_STYLE } from "@/domain/design/renderRequest";
import { STYLE_LOOKS } from "@/domain/design/taste";
import { fittingsIn } from "@/domain/interior/fittings";
import { FLOOR_TONE_SWATCH, takesFloorTone } from "@/domain/interior/furnitureColours";
import { PAINT_SWATCH } from "@/domain/interior/paint";
import type { FloorTone, Furniture, Id, Level, PlanDocument, Point2, RoomType } from "@/domain/plan/types";
import type { InteriorStyle } from "@/domain/project/schema";
import type { Fixture } from "./fixtures";
import { ownShade } from "./furnitureModel";
import { FINISH_TONE, roomFinish } from "../scene/finishes";
import { furnitureRug } from "../scene/furnitureSymbols";

/**
 * What makes a room look lived in and finished, worked out from the plan:
 * skirting, door frames and window linings; tiled bathroom walls; fronts,
 * handles, wall units and a splashback for the kitchen; rugs, curtains,
 * pictures and lamps to go with the furniture. Only 3D shows it: nothing
 * here is part of the plan. Plain data in the house model's frame (plan x
 * and y, z up, metres), so it can be tested without WebGL.
 */

export type DetailTone = "trim" | "tile" | "splash" | "front" | "wood" | "worktop" | "counter" | "sink" | "metal" | "dark" | "black_glass" | "glass" | "mirror" | "mount" | "art";

/** An upright box, square to the plan. */
export interface Detail {
  rect: Rect;
  z0: number;
  z1: number;
  tone: DetailTone;
  style?: InteriorStyle;
  /** The shade of a piece with its own colour. */
  colour?: string;
  /** Which tile, worktop or metal it is, for tones that come in several. */
  finish?: string;
  /** The piece of furniture it's part of, and moves with. */
  of?: Id;
}

/** A pair of curtains' panel: hanging along a wall face, folding into the room. */
export interface Curtain {
  /** Middle of the panel on the wall face, and the way into the room. */
  at: Point2;
  into: Point2;
  width: number;
  z0: number;
  z1: number;
  style?: InteriorStyle;
}

export interface Lamp {
  kind: "pendant" | "table" | "downlight";
  at: Point2;
  /** Where it hangs from, or stands on. */
  z: number;
  /** For a pendant: how far its shade's bottom hangs below `z`. */
  drop?: number;
  /** The piece it stands on, whose height depends on the style shown. */
  on?: Furniture;
  style?: InteriorStyle;
  /** One of the user's own pieces, drawn with the furniture: here it only gives light. */
  own?: boolean;
}

/** A window as a source of daylight: its middle on the inside face, its size and the way the light goes. */
export interface Daylight {
  at: Point2;
  into: Point2;
  width: number;
  z0: number;
  z1: number;
}

/** A wall as seen from a room: one face from end to end and floor to ceiling, with its doors and windows left out. */
export interface WallFace {
  horizontal: boolean;
  /** Where the face is: y for a horizontal one, x for a vertical one. */
  line: number;
  into: Point2;
  from: number;
  to: number;
  z0: number;
  z1: number;
  holes: Array<{ from: number; to: number; z0: number; z1: number }>;
}

/** A door leaf shut in its frame: its middle, and the way it runs from its hinge. */
export interface Shut {
  openingId: Id;
  at: Point2;
  angle: number;
}

export interface Rug {
  shape: MultiPolygon;
  z: number;
  style?: InteriorStyle;
  /** The piece of furniture it's laid under. */
  of?: Id;
}

export interface RoomInterior {
  roomId: Id;
  levelId: Id;
  type: RoomType;
  clear: MultiPolygon;
  bounds: Rect;
  floorZ: number;
  ceilingZ: number;
  /** The floor's and walls' overall colours, which tint the light they throw back. */
  tones: { floor: string; walls: string };
  windows: Daylight[];
  /** Its inside doors, as they stand when shut. */
  doors: Shut[];
  walls: WallFace[];
  /** Part of the building: there with or without furniture. */
  fittings: Detail[];
  lights: Lamp[];
  /** Goes with the furniture. */
  decor: Detail[];
  /** Taps, handles and the like, which aren't boxes. */
  fixtures: Fixture[];
  rugs: Rug[];
  curtains: Curtain[];
  lamps: Lamp[];
  vases: Array<{ at: Point2; z: number; on?: Furniture; style?: InteriorStyle }>;
}

const SKIRTING = { height: 0.11, depth: 0.014 };
const CASING = { width: 0.07, depth: 0.02 };
const TILE_HEIGHT = 1.2;
const TILE_DEPTH = 0.005;
const WORKTOP_Z = 0.9;
const WALL_UNIT = { z0: 1.45, z1: 2.15, depth: 0.34 };
const CURTAINED = new Set<RoomType>(["living", "dining", "bedroom", "primary_bedroom", "office", "library", "playroom", "games"]);
const SOFA: ReadonlySet<string> = new Set(["sofa_3", "sofa_2", "corner_sofa"]);
/** Tables laid for a meal, with a light over them. */
const LAID: ReadonlySet<string> = new Set(["dining_set_4", "dining_set_6", "dining_set_8", "dining_set_10", "dining_set_round", "dining_table"]);
const TILED = new Set<RoomType>(["bathroom", "ensuite", "wc", "spa", "pool"]);
const PENDANT = new Set<RoomType>(["living", "dining", "kitchen_dining", "bedroom", "primary_bedroom", "office", "library", "playroom", "games"]);

type Span = [number, number];

/** What's left of some stretches with others taken out. */
export function without(spans: Span[], cuts: Span[]): Span[] {
  return cuts.reduce<Span[]>((left, [c0, c1]) => left.flatMap(([a, b]): Span[] => (c1 <= a || c0 >= b ? [[a, b]] : ([[a, c0], [c1, b]] as Span[]).filter(([x, y]) => y - x > 1e-3))), spans);
}

/** A door or window seen from a room: its stretch of the wall face, and the wall it's in. */
interface Hole {
  kind: "door" | "window";
  from: number;
  to: number;
  z0: number;
  z1: number;
  thickness: number;
  garage: boolean;
  bay: boolean;
  external: boolean;
}

/** A box against a wall face: `s0`–`s1` along it, `d0`–`d1` out into the room (negative goes into the wall). */
function against(edge: RoomEdge, s0: number, s1: number, d0: number, d1: number): Rect {
  const n = edge.horizontal ? edge.normal.y : edge.normal.x;
  const [a, b] = [edge.line - n * d0, edge.line - n * d1];
  const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
  return edge.horizontal ? { minX: s0, maxX: s1, minY: lo, maxY: hi } : { minX: lo, maxX: hi, minY: s0, maxY: s1 };
}

const onFace = (edge: RoomEdge, s: number): Point2 => (edge.horizontal ? { x: s, y: edge.line } : { x: edge.line, y: s });
const inward = (edge: RoomEdge): Point2 => ({ x: -edge.normal.x, y: -edge.normal.y });
const alongOf = (edge: RoomEdge, r: Rect): Span => (edge.horizontal ? [r.minX, r.maxX] : [r.minY, r.maxY]);

/** A box in a piece's own frame (back at +y), square to the plan as pieces turn by quarters. */
function local(item: Furniture, x0: number, x1: number, y0: number, y1: number): Rect {
  const a = toPlan(item, { x: x0, y: y0 });
  const b = toPlan(item, { x: x1, y: y1 });
  return { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) };
}

function holesOf(level: Level, edge: RoomEdge): Hole[] {
  const { axes } = deriveLevelGeometry(level);
  const out: Hole[] = [];
  for (const o of Object.values(level.openings)) {
    const axis = axes.get(o.wallId);
    if (!axis || axis.orientation !== (edge.horizontal ? "horizontal" : "vertical")) continue;
    const t = axis.wall.thickness;
    if (Math.abs(axis.line - edge.line) > t / 2 + 0.02) continue;
    // The wall lies beyond the face, on the side its normal points.
    if ((axis.line - edge.line) * (edge.horizontal ? edge.normal.y : edge.normal.x) < 0) continue;
    const a = pointAtParam(axis, o.offset);
    const b = pointAtParam(axis, o.offset + o.width);
    const from = edge.horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const to = edge.horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    if (Math.min(to, edge.to) - Math.max(from, edge.from) < 0.05) continue;
    const z0 = o.kind === "window" ? o.sillHeight : 0;
    out.push({ kind: o.kind, from, to, z0, z1: Math.min(z0 + o.height, axis.wall.height), thickness: t, garage: o.kind === "door" && !!o.garage, bay: o.kind === "window" && !!o.bay, external: axis.wall.role === "external" });
  }
  return out;
}

/** A cabinet's front: how far along it and how far out from it a box goes. */
interface Face {
  rect(s0: number, s1: number, d0: number, d1: number): Rect;
  at(s: number, d: number): Point2;
  facing: Point2;
}
function itemFace(item: Furniture, face: number): Face {
  const at = (s: number, d: number) => toPlan(item, { x: s, y: face - d });
  const [a, b] = [at(0, 0), at(0, 1)];
  return { rect: (s0, s1, d0, d1) => local(item, s0, s1, face - d1, face - d0), at, facing: { x: Math.round(b.x - a.x), y: Math.round(b.y - a.y) } };
}
function wallFace(edge: RoomEdge, depth: number): Face {
  const into = inward(edge);
  const at = (s: number, d: number) => {
    const p = onFace(edge, s);
    return { x: p.x + into.x * (depth + d), y: p.y + into.y * (depth + d) };
  };
  return { rect: (s0, s1, d0, d1) => against(edge, s0, s1, depth + d0, depth + d1), at, facing: into };
}

type Fitted = ReturnType<typeof fittingsIn>;
/** How a room's units are made, and the list what isn't a box goes on. */
interface Look extends Fitted {
  style: InteriorStyle | undefined;
  fixtures: Fixture[];
}

/** What a unit's doors are made of: paint, or wood with its grain. */
function frontOf(item: Furniture, look: Look): Pick<Detail, "tone" | "style" | "colour"> {
  const own = ownShade(item, "white") ?? {};
  return { tone: item.colour === "oak" || item.colour === "walnut" ? "wood" : "front", style: look.style, ...own };
}

const DOOR = 0.02;
/** One door or drawer front, in the room's style. */
function leaf(f: Face, s0: number, s1: number, z0: number, z1: number, item: Furniture, look: Look, doors = look.doors): Detail[] {
  const front = frontOf(item, look);
  const part = (a: number, b: number, c: number, d: number, from: number, to: number): Detail => ({ rect: f.rect(a, b, from, to), z0: c, z1: d, ...front });
  const [w, h] = [s1 - s0, z1 - z0];
  if (doors === "slab" || w < 0.12 || h < 0.09) return [part(s0, s1, z0, z1, 0, DOOR)];
  if (doors === "reeded") {
    look.fixtures.push({ kind: "ribs", at: f.at((s0 + s1) / 2, 0.01), facing: f.facing, z: z0, width: w, height: h, ...(front.colour ? { colour: front.colour } : {}), ...(look.style ? { style: look.style } : {}) });
    return [part(s0, s1, z0, z1, 0, 0.0105)];
  }
  if (doors === "slatted") {
    const count = Math.max(3, Math.round(w / 0.032));
    const pitch = w / count;
    return [{ rect: f.rect(s0, s1, 0, 0.005), z0, z1, tone: "dark" }, ...Array.from({ length: count }, (_, i) => part(s0 + i * pitch + 0.004, s0 + (i + 1) * pitch - 0.004, z0, z1, 0.004, DOOR))];
  }
  const rail = h < 0.22 ? Math.min(0.04, h * 0.26) : Math.min(0.065, w * 0.22);
  const out = [
    part(s0 + rail, s1 - rail, z0 + rail, z1 - rail, 0, 0.011),
    part(s0, s0 + rail, z0, z1, 0, DOOR),
    part(s1 - rail, s1, z0, z1, 0, DOOR),
    part(s0 + rail, s1 - rail, z0, z0 + rail, 0, DOOR),
    part(s0 + rail, s1 - rail, z1 - rail, z1, 0, DOOR),
  ];
  // A panelled door has a raised field inside its frame, stepped up to it.
  if (doors === "panelled" && w > 2 * rail + 0.1 && h > 2 * rail + 0.1) for (const [i, d] of [[0.024, 0.0145], [0.036, 0.018]]) out.push(part(s0 + rail + i, s1 - rail - i, z0 + rail + i, z1 - rail - i, 0.01, d));
  return out;
}

/** What a door or drawer is opened by. `at` is the end of a door its handle is near; a drawer's is along its top. */
function handle(f: Face, s0: number, s1: number, z0: number, z1: number, at: "top" | "bottom" | "drawer", side: -1 | 1, look: Look): Detail[] {
  const { handles: kind, metal } = look;
  if (kind === "none") return [];
  const bar = (a: number, b: number, c: number, d: number, from: number, to: number): Detail => ({ rect: f.rect(a, b, from, to), z0: c, z1: d, tone: "metal", finish: metal });
  const [w, mid] = [s1 - s0, (s0 + s1) / 2];
  const edge = at === "bottom" ? z0 : z1;
  const way = at === "bottom" ? 1 : -1;
  if (kind === "rail") {
    // A lip along the whole edge.
    const [a, b] = at === "bottom" ? [edge - 0.004, edge + 0.014] : [edge - 0.014, edge + 0.004];
    return [bar(s0 + 0.004, s1 - 0.004, a, b, DOOR, DOOR + 0.016), bar(s0 + 0.004, s1 - 0.004, at === "bottom" ? b - 0.002 : a - 0.014, at === "bottom" ? b + 0.014 : a + 0.002, DOOR + 0.012, DOOR + 0.016)];
  }
  if (at === "drawer" || kind === "bar") {
    const z = at === "drawer" ? (z1 - z0 < 0.2 ? (z0 + z1) / 2 : z1 - 0.07) : edge + way * 0.05;
    if (kind === "bar") {
      const half = Math.min(0.09, w * 0.3);
      return [bar(mid - half, mid + half, z - 0.005, z + 0.005, DOOR + 0.02, DOOR + 0.03), ...[-1, 1].map((e) => bar(mid + e * (half - 0.018) - 0.004, mid + e * (half - 0.018) + 0.004, z - 0.004, z + 0.004, DOOR, DOOR + 0.021))];
    }
    look.fixtures.push({ kind, at: f.at(mid, DOOR), facing: f.facing, z: kind === "cup" ? z - 0.01 : z, metal });
    return [];
  }
  // Doors with cups on their drawers have knobs, on the side they open from.
  look.fixtures.push({ kind: "knob", at: f.at(side > 0 ? s1 - 0.033 : s0 + 0.033, DOOR), facing: f.facing, z: edge + way * 0.085, metal });
  return [];
}

/** Doors or a stack of drawers over a stretch of cabinet, with a gap between them. */
function fronts(item: Furniture, f: Face, span: Span, z: Span, unit: number, look: Look, as: "doors" | "drawers" | "hung" = "doors"): Detail[] {
  const n = Math.max(1, Math.round((span[1] - span[0]) / unit));
  const w = (span[1] - span[0]) / n;
  const gap = 0.002;
  // What shows between the doors is the shade behind them, not the cabinet's white edge.
  const out: Detail[] = as === "hung" ? [] : [{ rect: f.rect(span[0] + 0.001, span[1] - 0.001, 0, 0.003), z0: z[0], z1: z[1], tone: "dark" }];
  for (let i = 0; i < n; i++) {
    const [x0, x1] = [span[0] + i * w + gap, span[0] + (i + 1) * w - gap];
    if (as === "drawers") {
      const high = z[1] - z[0];
      const [low, middle] = [z[0] + high * 0.41, z[0] + high * 0.8];
      for (const [a, b] of [[z[0], low], [low, middle], [middle, z[1]]]) out.push(...leaf(f, x0, x1, a + gap, b - gap, item, look), ...handle(f, x0, x1, a + gap, b - gap, "drawer", 1, look));
    } else out.push(...leaf(f, x0, x1, z[0] + gap, z[1] - gap, item, look), ...handle(f, x0, x1, z[0] + gap, z[1] - gap, as === "hung" ? "bottom" : "top", i % 2 ? -1 : 1, look));
  }
  return out;
}

/** A wardrobe's tall flat doors, opening from the middle of each pair. */
function tallDoors(item: Furniture, span: Span, z: Span, face: number, style: InteriorStyle | undefined): Detail[] {
  const n = Math.max(1, Math.round((span[1] - span[0]) / 0.5));
  const w = (span[1] - span[0]) / n;
  const own = ownShade(item, "white") ?? {};
  const out: Detail[] = [{ rect: local(item, span[0] + 0.001, span[1] - 0.001, face - 0.003, face), z0: z[0], z1: z[1], tone: "dark" }];
  for (let i = 0; i < n; i++) {
    const [x0, x1] = [span[0] + i * w + 0.002, span[0] + (i + 1) * w - 0.002];
    const x = i % 2 === 0 ? x1 - 0.05 : x0 + 0.05;
    out.push({ rect: local(item, x0, x1, face - 0.02, face), z0: z[0] + 0.002, z1: z[1] - 0.002, tone: "front", style, ...own });
    out.push({ rect: local(item, x - 0.007, x + 0.007, face - 0.045, face - 0.02), z0: (z[0] + z[1]) / 2 - 0.16, z1: (z[0] + z[1]) / 2 + 0.16, tone: "metal" });
  }
  return out;
}

/** Where the hob is along a run of units, as furnitureModel places it; null in one too short for it. */
const hobAlong = (item: Furniture): number | null => (item.width >= 1.8 ? item.width * 0.22 : null);

/** An oven built in under the hob: a black glass door, its controls over it and a bar to open it by. */
function oven(item: Furniture, at: number, z: Span, face: number): Detail[] {
  const [x0, x1] = [at - 0.298, at + 0.298];
  const controls = z[1] - 0.11;
  return [
    { rect: local(item, at - 0.3, at + 0.3, face - 0.003, face), z0: z[0], z1: z[1], tone: "dark" },
    { rect: local(item, x0, x1, face - 0.022, face), z0: controls + 0.002, z1: z[1] - 0.002, tone: "metal" },
    { rect: local(item, at - 0.07, at + 0.07, face - 0.024, face), z0: controls + 0.035, z1: controls + 0.08, tone: "black_glass" },
    { rect: local(item, x0, x1, face - 0.022, face), z0: z[0] + 0.14, z1: controls - 0.002, tone: "black_glass" },
    { rect: local(item, x0, x1, face - 0.02, face), z0: z[0] + 0.002, z1: z[0] + 0.136, tone: "metal" },
    { rect: local(item, at - 0.24, at + 0.24, face - 0.062, face - 0.046), z0: controls - 0.06, z1: controls - 0.044, tone: "metal" },
    ...[-0.21, 0.21].map((s): Detail => ({ rect: local(item, at + s - 0.008, at + s + 0.008, face - 0.05, face - 0.02), z0: controls - 0.058, z1: controls - 0.046, tone: "metal" })),
  ];
}

/** The worktop a piece has: its own, or the one that goes with the room's style. */
export const worktopOf = (item: Pick<Furniture, "top">, style: InteriorStyle | undefined) => item.top ?? STYLE_LOOKS[style ?? DEFAULT_INTERIOR_STYLE]?.worktop[0] ?? "white_stone";

const SKIN = 0.002;
/** The stone or wood over the plain box of a worktop, leaving out the sink. */
function counter(item: Furniture, hole: Rect | null, look: Look): Detail[] {
  const [x, y, h] = [item.width / 2, item.depth / 2, item.height];
  const finish = worktopOf(item, look.style);
  const top = (x0: number, x1: number, y0: number, y1: number): Detail => ({ rect: local(item, x0, x1, y0, y1), z0: h - 0.001, z1: h + SKIN, tone: "counter", finish });
  const edge = (x0: number, x1: number, y0: number, y1: number): Detail => ({ rect: local(item, x0, x1, y0, y1), z0: h - 0.041, z1: h + SKIN, tone: "counter", finish });
  return [
    ...(hole ? [top(-x, hole.minX, -y, y), top(hole.maxX, x, -y, y), ...(hole.minY > -y + 0.02 ? [top(hole.minX, hole.maxX, -y, hole.minY)] : []), top(hole.minX, hole.maxX, hole.maxY, y)] : [top(-x, x, -y, y)]),
    // A Belfast sink comes right through the front.
    ...(hole && hole.minY <= -y + 0.02 ? [edge(-x, hole.minX, -y - SKIN, -y), edge(hole.maxX, x, -y - SKIN, -y)] : [edge(-x, x, -y - SKIN, -y)]),
    ...[-1, 1].map((s) => edge(s > 0 ? x : -x - SKIN, s > 0 ? x + SKIN : -x, -y, y)),
    ...(item.kind === "kitchen_island" ? [edge(-x, x, y, y + SKIN)] : []),
  ];
}

/** The sink set in a run of units, over the plain steel bowl furnitureModel cuts for it, and its tap. */
function sink(item: Furniture, at: number, look: Look): { parts: Detail[]; hole: Rect } {
  const [x, y, h] = [item.width / 2, item.depth / 2, item.height];
  const [s0, s1, f, b] = [Math.max(-x + 0.05, at - 0.27), Math.min(x - 0.05, at + 0.27), -y + 0.1, y - 0.13];
  const base = h - 0.19;
  const belfast = look.sink === "belfast";
  const parts: Detail[] = [];
  const colour = belfast ? "#f4f2ec" : look.sink === "black" ? "#2a2b2c" : undefined;
  const wall = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => parts.push({ rect: local(item, x0, x1, y0, y1), z0, z1, tone: colour ? "sink" : "metal", ...(colour ? { colour } : {}) });
  if (colour) {
    const t = belfast ? 0.03 : 0.014;
    const rim = h + (belfast ? 0.001 : 0.004);
    wall(s0 - 0.001, s1 + 0.001, f - 0.001, b + 0.001, base, base + 0.003);
    wall(s0 - 0.001, s0 + t, f - 0.001, b + 0.001, base, rim);
    wall(s1 - t, s1 + 0.001, f - 0.001, b + 0.001, base, rim);
    wall(s0 + t, s1 - t, b - t, b + 0.001, base, rim);
    // The front of a Belfast sink stands out past the doors.
    if (belfast) wall(s0 - 0.001, s1 + 0.001, -y - 0.012, f + 0.012, h - 0.235, h + 0.001);
    else wall(s0 + t, s1 - t, f - 0.001, f + t, base, rim);
  }
  if (look.sink === "double") wall(at + 0.055, at + 0.085, f + 0.01, b - 0.01, base, h - 0.03);
  parts.push({ rect: local(item, at - 0.03, at + 0.03, (f + b) / 2 - 0.03, (f + b) / 2 + 0.03), z0: base + 0.002, z1: base + 0.008, tone: "metal", finish: belfast || look.sink === "black" ? look.metal : "steel" });
  const face = itemFace(item, 0);
  look.fixtures.push({ kind: "tap", style: look.tap, metal: look.metal, at: toPlan(item, { x: at, y: y - 0.075 }), facing: face.facing, z: h });
  return { parts, hole: { minX: s0, maxX: s1, minY: belfast ? -y : f, maxY: b } };
}

/** What the box models of units, wardrobes and showers leave out. */
function fitOut(item: Furniture, look: Look): Detail[] {
  const x = item.width / 2;
  const y = item.depth / 2;
  const h = item.height;
  switch (item.kind) {
    case "kitchen_run":
    case "kitchen_island":
    case "worktop": {
      const up: Span = [0.1, h - 0.045];
      const front = itemFace(item, -y + 0.05);
      const out: Detail[] = [];
      if (item.kind === "kitchen_run") {
        const hob = hobAlong(item);
        // The sink has a unit to itself, which takes in any sliver left beside it.
        const s = item.width >= 1.8 ? -x + item.width * 0.3 : 0;
        const past = hob === null ? x : hob - 0.3;
        const [a, b] = [s - 0.3 < -x + 0.2 ? -x : s - 0.3, s + 0.3 > past - 0.2 ? past : s + 0.3];
        if (a > -x) out.push(...fronts(item, front, [-x, a], up, 0.6, look));
        // Under a Belfast sink the doors stop short of its apron.
        out.push(...fronts(item, front, [a, b], look.sink === "belfast" ? [up[0], h - 0.24] : up, b - a > 0.55 ? 0.35 : 0.6, look));
        if (look.sink === "belfast") for (const [c, d] of without([[a, b]], [[s - 0.271, s + 0.271]])) out.push(...leaf(front, c + 0.001, d - 0.001, h - 0.24, up[1], item, look, "slab"));
        if (b < past) out.push(...fronts(item, front, [b, past], up, 0.8, look, hob === null ? "doors" : "drawers"));
        if (hob !== null) out.push(...oven(item, hob, up, -y + 0.05), ...fronts(item, front, [hob + 0.3, x], up, 0.6, look));
        const made = sink(item, s, look);
        out.push(...made.parts, ...counter(item, made.hole, look));
      } else {
        const units = Math.max(1, Math.round(item.width / 0.6));
        // An island has drawers at one end and doors along the rest.
        const drawers = item.kind === "kitchen_island" && units > 1 ? -x + item.width / units : -x;
        if (drawers > -x) out.push(...fronts(item, front, [-x, drawers], up, 0.6, look, "drawers"));
        out.push(...fronts(item, front, [drawers, x], up, 0.6, look), ...counter(item, null, look));
      }
      if (item.kind === "kitchen_island") {
        // Panels on the back and ends, as you see an island from all round.
        const back: Face = { rect: (s0, s1, d0, d1) => local(item, s0, s1, y + d0, y + d1), at: (s, d) => toPlan(item, { x: s, y: y + d }), facing: { x: -front.facing.x, y: -front.facing.y } };
        const panels = Math.max(1, Math.round(item.width / 0.6));
        for (let i = 0; i < panels; i++) out.push(...leaf(back, -x + (i * item.width) / panels, -x + ((i + 1) * item.width) / panels, up[0], up[1], item, look));
        for (const s of [-1, 1]) out.push({ rect: local(item, s * x, s * (x + 0.012), -y + 0.05, y + 0.012), z0: up[0], z1: up[1], ...frontOf(item, look) });
      }
      return out;
    }
    case "wardrobe":
      return tallDoors(item, [-x, x], [0.06, h - 0.02], -y, look.style);
    default:
      return [];
  }
}

/** The wall face a piece backs onto, if it stands against one. */
function wallBehind(item: Furniture, edges: RoomEdge[]): RoomEdge | null {
  const back = backDirection(item.rotation);
  const r = furnitureRect(item);
  return (
    edges.find((e) => {
      if (e.normal.x !== back.x || e.normal.y !== back.y) return false;
      const face = e.horizontal ? (back.y > 0 ? r.maxY : r.minY) : back.x > 0 ? r.maxX : r.minX;
      const [a, b] = alongOf(e, r);
      return Math.abs(face - e.line) < 0.2 && Math.min(b, e.to) - Math.max(a, e.from) > (b - a) * 0.6;
    }) ?? null
  );
}

function roomInterior(level: Level, roomId: Id, styles: Map<Id, InteriorStyle>, house: InteriorStyle | undefined): RoomInterior | null {
  const ctx = roomContext(level, roomId);
  const room = level.rooms[roomId];
  if (!ctx || !room) return null;
  const base = level.elevation;
  const middle = { x: (ctx.bounds.minX + ctx.bounds.maxX) / 2, y: (ctx.bounds.minY + ctx.bounds.maxY) / 2 };
  const extension = extensionParts(level).find(({ rect: r }) => middle.x > r.minX && middle.x < r.maxX && middle.y > r.minY && middle.y < r.maxY);
  const ceiling = extension?.height ?? level.defaultWallHeight;
  const items = furnitureInRoom(level, roomId);
  const tiled = TILED.has(room.type);
  const style = room.interiorStyle ?? undefined;
  const finish = roomFinish({ floorMaterial: room.floorMaterial, type: room.type });
  const own = fittingsIn(room, style ?? house ?? DEFAULT_INTERIOR_STYLE);
  const fittings: Detail[] = [];
  const fixtures: Fixture[] = [];
  const decor: Detail[] = [];
  const curtains: Curtain[] = [];
  const windows: Daylight[] = [];
  const walls: WallFace[] = [];

  const holes = new Map(ctx.edges.map((e) => [e, holesOf(level, e)]));
  for (const edge of ctx.edges) {
    const all = holes.get(edge)!;
    const doors = all.filter((h) => h.kind === "door");
    const into = inward(edge);
    walls.push({ horizontal: edge.horizontal, line: edge.line, into, from: edge.from, to: edge.to, z0: base, z1: base + ceiling, holes: all.map((h) => ({ from: h.from, to: h.to, z0: base + h.z0, z1: base + h.z1 })) });
    const whole: Span[] = [[edge.from, edge.to]];
    const past = doors.map((d): Span => (d.garage ? [d.from, d.to] : [d.from - CASING.width, d.to + CASING.width]));
    if (tiled) {
      // Tiles to a little above the basin, over the full height round a shower, or only by the bath and the shower, with a trim along the top.
      const along = (wanted: (i: (typeof items)[number]) => boolean) =>
        items
          .filter((i) => wanted(i) && edgeTouches(edge, furnitureRect(i)))
          .map((i) => alongOf(edge, furnitureRect(i)))
          .map(([a, b]): Span => [Math.max(a, edge.from), Math.min(b, edge.to)]);
      const tall = along((i) => i.kind === "shower" || i.design === "bath-screen");
      const low = own.tileHeight === "shower_only" ? along((i) => i.kind === "bath").flatMap((s) => without([s], tall)) : without(whole, tall);
      for (const [a, b] of without(without(without(whole, tall), low), past)) fittings.push({ rect: against(edge, a, b, 0, SKIRTING.depth), z0: 0, z1: SKIRTING.height, tone: "trim" });
      const full = ceiling - 0.005;
      const tile = { tone: "tile", finish: own.tiles } as const;
      for (const [spans, top] of [[low, own.tileHeight === "full" ? full : TILE_HEIGHT], [tall, full]] as const) {
        // Round each window the tiles stop under the sill and start again over its head.
        for (const [a, b] of without([...spans], past)) {
          const cut = all.filter((h) => h.kind === "window" && h.z0 < top && h.to > a && h.from < b);
          for (const [c, d] of without([[a, b]], cut.map((h): Span => [h.from, h.to]))) fittings.push({ rect: against(edge, c, d, 0, TILE_DEPTH), z0: 0, z1: top, ...tile });
          for (const h of cut) {
            const [c, d] = [Math.max(a, h.from), Math.min(b, h.to)];
            fittings.push({ rect: against(edge, c, d, 0, TILE_DEPTH), z0: 0, z1: h.z0, ...tile });
            if (h.z1 < top) fittings.push({ rect: against(edge, c, d, 0, TILE_DEPTH), z0: h.z1, z1: top, ...tile });
          }
          if (top === TILE_HEIGHT) for (const [c, d] of without([[a, b]], cut.map((h): Span => [h.from, h.to]))) fittings.push({ rect: against(edge, c, d, 0, TILE_DEPTH + 0.006), z0: top, z1: top + 0.012, tone: "trim" });
        }
      }
    } else for (const [a, b] of without(whole, past)) fittings.push({ rect: against(edge, a, b, 0, SKIRTING.depth), z0: 0, z1: SKIRTING.height, tone: "trim" });

    for (const d of doors) {
      if (d.garage) continue;
      const clip = (a: number, b: number): Span => [Math.max(a, edge.from), Math.min(b, edge.to)];
      const head = Math.min(d.z1 + CASING.width, ceiling - 0.01);
      for (const [a, b] of [clip(d.from - CASING.width, d.from), clip(d.to, d.to + CASING.width)]) if (b - a > 0.01) fittings.push({ rect: against(edge, a, b, 0, CASING.depth), z0: 0, z1: head, tone: "trim" });
      const [a, b] = clip(d.from, d.to);
      if (b > a && head > d.z1) fittings.push({ rect: against(edge, a, b, 0, CASING.depth), z0: d.z1, z1: head, tone: "trim" });
      lining(edge, d, d.external ? 0.3 : 0.5, fittings);
      // The floor carries on through the doorway, each room's half of it, or the garden would show between them.
      if (b > a) fittings.push({ rect: against(edge, a, b, -d.thickness / 2, 0.001), z0: 0, z1: 0.041, tone: "wood" });
    }
    for (const w of all.filter((h) => h.kind === "window")) {
      windows.push({ at: onFace(edge, (w.from + w.to) / 2), into: inward(edge), width: w.to - w.from, z0: base + w.z0, z1: base + w.z1 });
      if (w.bay) continue;
      lining(edge, w, 0.3, fittings);
      // The window board, a little proud of the wall.
      fittings.push({ rect: against(edge, w.from - 0.04, w.to + 0.04, 0, 0.05), z0: w.z0 - 0.028, z1: w.z0 + 0.004, tone: "trim" });
      if (!items.length || !CURTAINED.has(room.type) || w.to - w.from < 0.8) continue;
      const panel = Math.min(0.42, (w.to - w.from) * 0.24);
      const top = Math.min(w.z1 + 0.14, ceiling - 0.03);
      const hung: Span[] = [];
      for (const [a, b] of [[w.from - panel + 0.06, w.from + 0.06], [w.to - 0.06, w.to + panel - 0.06]] as Span[]) {
        const strip = against(edge, a, b, 0, 0.16);
        const blocked = a < edge.from || b > edge.to || doors.some((d) => d.to + CASING.width > a && d.from - CASING.width < b) || items.some((i) => (takesRoom(i.kind) || mountOf(i.kind) === "wall") && rectOverlapArea(strip, furnitureRect(i)) > 1e-4);
        if (blocked) continue;
        curtains.push({ at: onFace(edge, (a + b) / 2), into: inward(edge), width: b - a, z0: 0.015, z1: top - 0.02, ...(style ? { style } : {}) });
        hung.push([a, b]);
      }
      if (hung.length) {
        const [a, b] = [Math.max(edge.from + 0.01, w.from - panel), Math.min(edge.to - 0.01, w.to + panel)];
        decor.push({ rect: against(edge, a, b, 0.07, 0.09), z0: top - 0.02, z1: top, tone: "dark" });
      }
    }
  }

  const lamps: Lamp[] = [];
  const vases: RoomInterior["vases"] = [];
  const rugs: Rug[] = [];
  const usersRugs = items.filter((i) => mountOf(i.kind) === "rug").map(furnitureRect);
  const hung = items.filter((i) => mountOf(i.kind) === "wall").map((i) => ({ rect: furnitureRect(i), z: heights(i) }));
  /** Whether the wall there has something of the user's own on it. */
  const taken = (r: Rect, z0: number, z1: number) => hung.some((h) => h.z[0] < z1 && h.z[1] > z0 && rectOverlapArea(h.rect, r) > 0);
  const laden = new Set(items.filter((i) => mountOf(i.kind) === "top").map((i) => supportOf(items, i)?.id));
  const ownRug = (r: Rect) => usersRugs.some((u) => rectOverlapArea(u, r) > 0.05);
  const boundsOf = (ring: Point2[]): Rect => ({ minX: Math.min(...ring.map((p) => p.x)), maxX: Math.max(...ring.map((p) => p.x)), minY: Math.min(...ring.map((p) => p.y)), maxY: Math.max(...ring.map((p) => p.y)) });
  for (const item of items) {
    const own = styles.get(item.id);
    const look: Look = { ...fittingsIn(room, own ?? house ?? DEFAULT_INTERIOR_STYLE), style: own ?? house, fixtures: [] };
    if (item.kind !== "wardrobe" || !assetForItem(item, own)) decor.push(...fitOut(item, look).map((d) => ({ ...d, of: item.id })));
    fixtures.push(...look.fixtures.map((f) => ({ ...f, of: item.id })));
    const edge = wallBehind(item, ctx.edges);
    const ring = furnitureRug(item);
    if (ring && !ownRug(boundsOf(ring))) {
      const shape = ctx.clear.flatMap((floor) => intersection({ outer: ring, holes: [] }, floor));
      if (shape.length) rugs.push({ shape, z: base, of: item.id, ...(own ? { style: own } : {}) });
    }
    // A sofa with no table before it still has a rug to put your feet on.
    if (!ring && SOFA.has(item.kind) && !items.some((i) => i.kind === "coffee_table")) {
      const r = local(item, -item.width / 2 - 0.15, item.width / 2 + 0.15, -item.depth / 2 - 1.45, -item.depth / 2 + 0.25);
      const outer = ownRug(r) ? [] : [{ x: r.minX, y: r.minY }, { x: r.maxX, y: r.minY }, { x: r.maxX, y: r.maxY }, { x: r.minX, y: r.maxY }];
      const shape = outer.length ? ctx.clear.flatMap((floor) => intersection({ outer, holes: [] }, floor)) : [];
      if (shape.length) rugs.push({ shape, z: base, of: item.id, ...(own ? { style: own } : {}) });
    }
    const bare = !laden.has(item.id);
    if (bare && item.kind === "bedside_table") lamps.push({ kind: "table", at: item.position, z: base + item.height, on: item, ...(own ? { style: own } : {}) });
    if (bare && item.kind === "sideboard") lamps.push({ kind: "table", at: toPlan(item, { x: item.width * 0.36, y: 0 }), z: base + item.height, on: item, ...(own ? { style: own } : {}) });
    if (bare && LAID.has(item.kind)) vases.push({ at: item.position, z: base + item.height, on: item, ...(own ? { style: own } : {}) });
    if (bare && item.kind === "coffee_table") vases.push({ at: toPlan(item, { x: item.width * 0.22, y: 0 }), z: base + item.height, on: item, ...(own ? { style: own } : {}) });
    if (!edge) continue;
    const near = holes.get(edge)!;
    const [a, b] = alongOf(edge, furnitureRect(item));
    const mid = (a + b) / 2;
    if (item.kind === "kitchen_run") {
      const over: Look = { ...look, fixtures };
      kitchenWall(edge, item, near, items, ceiling, over, decor, taken);
    }
    if (item.kind === "basin") {
      const w = Math.min(item.width, 0.7) / 2;
      if (!near.some((h) => h.to > mid - w && h.from < mid + w && h.z1 > 1.1) && !taken(against(edge, mid - w, mid + w, 0, 0.05), 1.1, 1.9)) {
        decor.push({ rect: against(edge, mid - w - 0.015, mid + w + 0.015, 0, TILE_DEPTH + 0.018), z0: 1.1, z1: 1.9, tone: "metal" });
        decor.push({ rect: against(edge, mid - w, mid + w, 0, TILE_DEPTH + 0.022), z0: 1.115, z1: 1.885, tone: "mirror" });
      }
    }
    // Pictures over the sofa, bed or sideboard, where there's clear wall for them.
    const count = item.kind === "sofa_3" || item.kind === "corner_sofa" || item.kind === "sideboard" ? 2 : item.kind === "sofa_2" || item.kind === "bed_double" || item.kind === "bed_king" ? 1 : 0;
    const [pw, ph] = count === 2 ? [0.55, 0.75] : [0.95, 0.65];
    const total = count * pw + (count - 1) * 0.12;
    const [z0, z1] = [1.32, 1.32 + ph];
    const clear = !near.some((h) => h.to + 0.1 > mid - total / 2 && h.from - 0.1 < mid + total / 2) && mid - total / 2 > edge.from + 0.05 && mid + total / 2 < edge.to - 0.05;
    if (count && clear && !taken(against(edge, mid - total / 2, mid + total / 2, 0, 0.05), z0, z1) && z1 < ceiling - 0.15) {
      for (let i = 0; i < count; i++) {
        const s0 = mid - total / 2 + i * (pw + 0.12);
        const s1 = s0 + pw;
        decor.push({ rect: against(edge, s0, s1, 0, 0.022), z0, z1, tone: "wood", ...(own ? { style: own } : {}) });
        decor.push({ rect: against(edge, s0 + 0.018, s1 - 0.018, 0, 0.024), z0: z0 + 0.018, z1: z1 - 0.018, tone: "mount" });
        decor.push({ rect: against(edge, s0 + 0.075, s1 - 0.075, 0, 0.026), z0: z0 + 0.075, z1: z1 - 0.075, tone: "art" });
      }
    }
  }

  const lights: Lamp[] = [];
  const top = base + ceiling;
  const table = items.find((i) => LAID.has(i.kind));
  const inFloor = (p: Point2) => ctx.clear.some((poly) => pointInPolygon(poly, p));
  const overhead = items.filter((i) => mountOf(i.kind) === "ceiling");
  for (const item of items) {
    const at = item.position;
    const drop = Math.min(0.9, item.height);
    if (item.kind === "pendant_light" || item.kind === "ceiling_fan") lights.push({ kind: "pendant", at, z: top, drop, own: true });
    // A lamp's light comes from 0.2 to 0.35 above where it stands.
    if (item.kind === "floor_lamp") lamps.push({ kind: "table", at, z: base + Math.max(0, item.height - 0.45), own: true });
    if (item.kind === "table_lamp" || item.kind === "wall_light") lamps.push({ kind: "table", at, z: base + footOf(item, items, ceiling, (f) => styles.get(f.id)), own: true });
  }
  if (!overhead.length && PENDANT.has(room.type) && (table || inFloor(middle))) lights.push({ kind: "pendant", at: table?.position ?? middle, z: top, drop: table ? 0.75 : 0.42 });
  if (!PENDANT.has(room.type) || room.type === "kitchen_dining") {
    const { bounds: r } = ctx;
    const [nx, ny] = [r.maxX - r.minX, r.maxY - r.minY].map((d) => Math.min(8, Math.max(1, Math.round(d / 1.5))));
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++) {
        const at = { x: r.minX + ((r.maxX - r.minX) * (i + 0.5)) / nx, y: r.minY + ((r.maxY - r.minY) * (j + 0.5)) / ny };
        if (inFloor(at) && !(table && Math.hypot(at.x - table.position.x, at.y - table.position.y) < 0.5)) lights.push({ kind: "downlight", at, z: top });
      }
  }

  const lift = (d: Detail): Detail => (base ? { ...d, z0: d.z0 + base, z1: d.z1 + base } : d);
  return {
    roomId,
    levelId: level.id,
    type: room.type,
    clear: ctx.clear,
    bounds: ctx.bounds,
    floorZ: base,
    ceilingZ: top,
    tones: { floor: toned(finish ? FINISH_TONE[finish] : "#e6d5bb", takesFloorTone(room.floorMaterial) ? room.floorTone : undefined), walls: room.wallColour ? PAINT_SWATCH[room.wallColour].shade : "#f6f4ef" },
    windows,
    doors: shutDoors(level, ctx.edges),
    walls,
    fittings: fittings.map(lift),
    lights,
    decor: decor.map(lift),
    fixtures: base ? fixtures.map((f) => ({ ...f, z: f.z + base })) : fixtures,
    rugs,
    curtains: base ? curtains.map((c) => ({ ...c, z0: c.z0 + base, z1: c.z1 + base })) : curtains,
    lamps,
    vases,
  };
}

function edgeTouches(edge: RoomEdge, r: Rect): boolean {
  const [a, b] = alongOf(edge, r);
  if (b < edge.from + 0.02 || a > edge.to - 0.02) return false;
  const n = edge.horizontal ? edge.normal.y : edge.normal.x;
  const face = edge.horizontal ? (n > 0 ? r.maxY : r.minY) : n > 0 ? r.maxX : r.minX;
  return Math.abs(face - edge.line) < 0.12;
}

/** White boards over the inside part of an opening's sides, head and foot, so the outside's brick or render stops at the frame. */
function lining(edge: RoomEdge, h: Hole, upTo: number, out: Detail[]) {
  const skin = 0.005;
  // From the face in to the frame, which sits in the middle of the wall.
  const deep = -(h.thickness / 2 - (h.kind === "window" ? h.thickness * 0.3 : 0) + (h.kind === "door" ? h.thickness * (upTo - 0.5) : 0));
  if (deep > -0.01) return;
  const side = (s0: number, s1: number, z0: number, z1: number) => out.push({ rect: against(edge, s0, s1, deep, 0.001), z0, z1, tone: "trim" });
  side(h.from, h.from + skin, h.z0, h.z1);
  side(h.to - skin, h.to, h.z0, h.z1);
  side(h.from, h.to, h.z1 - skin, h.z1);
  if (h.kind === "window") side(h.from, h.to, h.z0, h.z0 + skin);
}

/** What's behind the worktop, as a sheet or tiles on the wall. */
function splash(item: Furniture, look: Look): Pick<Detail, "tone" | "finish"> | null {
  if (look.splashback === "none") return null;
  if (look.splashback === "worktop") return { tone: "counter", finish: worktopOf(item, look.style) };
  if (look.splashback === "steel") return { tone: "metal", finish: "steel" };
  if (look.splashback === "glass") return { tone: "splash", finish: "glass" };
  return { tone: "splash", finish: look.splashback };
}

/** Splashback, wall units or shelves and an extractor hood over a run of kitchen units, clear of windows, doors and the fridge. */
function kitchenWall(edge: RoomEdge, item: Furniture, holes: Hole[], items: Furniture[], ceiling: number, look: Look, out: Detail[], taken: (r: Rect, z0: number, z1: number) => boolean) {
  const [a, b] = alongOf(edge, furnitureRect(item)).map((s) => Math.max(edge.from, Math.min(edge.to, s)));
  const { z0: low, depth } = WALL_UNIT;
  const high = Math.min(WALL_UNIT.z1, ceiling - 0.1);
  const cuts = holes.filter((h) => h.z1 > WORKTOP_Z).map((h): Span => [h.from, h.to]);
  const behind = splash(item, look);
  // A sheet is thicker than tiles.
  const thick = behind?.tone === "splash" && behind.finish !== "glass" ? TILE_DEPTH : 0.012;
  if (behind) {
    for (const [s0, s1] of without([[a, b]], cuts)) out.push({ rect: against(edge, s0, s1, 0, thick), z0: item.height, z1: low, ...behind });
    for (const h of holes) if (h.kind === "window" && h.z0 > item.height + 0.02 && h.to > a && h.from < b) out.push({ rect: against(edge, Math.max(a, h.from), Math.min(b, h.to), 0, thick), z0: item.height, z1: Math.min(h.z0, low), ...behind });
  }
  if (high - low < 0.4) return;
  // The hob, as furnitureModel places it: a hood goes over it.
  const along = hobAlong(item);
  const hob = along === null ? null : toPlan(item, { x: along, y: 0 });
  const h = hob ? (edge.horizontal ? hob.x : hob.y) : null;
  const windowed = cuts.map(([c, d]): Span => [c - 0.06, d + 0.06]);
  const hooded = h !== null && !windowed.some(([c, d]) => d > h - 0.3 && c < h + 0.3);
  if (hooded) {
    out.push({ rect: against(edge, h - 0.3, h + 0.3, 0.01, 0.46), z0: 1.6, z1: 1.66, tone: "metal" });
    out.push({ rect: against(edge, h - 0.12, h + 0.12, 0.01, 0.28), z0: 1.66, z1: ceiling, tone: "metal" });
    // The splashback carries on up behind the hood.
    if (behind) out.push({ rect: against(edge, h - 0.3, h + 0.3, 0, thick), z0: low, z1: 1.62, ...behind });
  }
  if (look.wallUnits === "none") return;
  const tall = items.filter((i) => i.id !== item.id && i.height > low && edgeTouches(edge, furnitureRect(i))).map((i) => alongOf(edge, furnitureRect(i)));
  let shelf = 0;
  for (const [s0, s1] of without([[a, b]], [...windowed, ...tall, ...(hooded ? [[h - 0.32, h + 0.32] as Span] : [])])) {
    if (s1 - s0 < 0.3) continue;
    const front = frontOf(item, look);
    if (look.wallUnits === "shelves") {
      if (taken(against(edge, s0, s1, 0, 0.1), low, high)) continue;
      const [from, to] = [s0 + 0.02, s1 - 0.02];
      for (const z of [low + 0.03, low + 0.4]) {
        out.push({ rect: against(edge, from, to, 0, 0.23), z0: z, z1: z + 0.032, tone: "wood", style: look.style });
        for (const s of to - from > 0.5 ? [from + 0.1, to - 0.1] : [(from + to) / 2]) out.push({ rect: against(edge, s - 0.01, s + 0.01, 0.002, 0.2), z0: z - 0.008, z1: z, tone: "metal", finish: look.metal }, { rect: against(edge, s - 0.01, s + 0.01, 0, 0.008), z0: z - 0.1, z1: z, tone: "metal", finish: look.metal });
        setOut(wallFace(edge, 0.12), from + 0.05, to - 0.05, z + 0.032, shelf++, look);
      }
      continue;
    }
    const n = Math.max(1, Math.round((s1 - s0) / 0.5));
    const w = (s1 - s0) / n;
    const face = wallFace(edge, depth);
    if (look.wallUnits === "doors") {
      out.push({ rect: against(edge, s0, s1, 0, depth), z0: low, z1: high, ...front });
      out.push(...fronts(item, face, [s0, s1], [low - 0.008, high + 0.002], 0.5, look, "hung"));
      continue;
    }
    // Behind glass there has to be a cupboard, with things in it.
    const t = 0.018;
    out.push({ rect: against(edge, s0, s1, 0, 0.012), z0: low, z1: high, ...front }, { rect: against(edge, s0, s1, 0, depth), z0: low, z1: low + t, ...front }, { rect: against(edge, s0, s1, 0, depth), z0: high - t, z1: high, ...front });
    const middle = (low + high) / 2;
    out.push({ rect: against(edge, s0 + t, s1 - t, 0.01, depth - 0.03), z0: middle - 0.008, z1: middle + 0.008, ...front });
    for (let i = 0; i <= n; i++) {
      const s = Math.min(s1 - t, Math.max(s0, s0 + i * w - t / 2));
      out.push({ rect: against(edge, s, s + t, 0, depth), z0: low, z1: high, ...front });
    }
    for (let i = 0; i < n; i++) {
      const [x0, x1, rail] = [s0 + i * w + 0.002, s0 + (i + 1) * w - 0.002, 0.05];
      const part = (c: number, d: number, z0: number, z1: number): Detail => ({ rect: face.rect(c, d, 0, DOOR), z0, z1, ...front });
      out.push(part(x0, x0 + rail, low, high), part(x1 - rail, x1, low, high), part(x0 + rail, x1 - rail, low, low + rail), part(x0 + rail, x1 - rail, high - rail, high), part((x0 + x1) / 2 - 0.008, (x0 + x1) / 2 + 0.008, low + rail, high - rail), part(x0 + rail, x1 - rail, middle - 0.008, middle + 0.008));
      out.push({ rect: face.rect(x0 + rail, x1 - rail, 0.008, 0.011), z0: low + rail, z1: high - rail, tone: "glass" });
      out.push(...handle(face, x0, x1, low, high, "bottom", i % 2 ? -1 : 1, look));
      for (const z of [low + t, middle + 0.008]) setOut(wallFace(edge, 0.16), x0 + 0.06, x1 - 0.06, z, shelf++, look);
    }
  }
}

/** Crockery along a shelf, a different thing each time. */
function setOut(f: Face, s0: number, s1: number, z: number, n: number, look: Look) {
  const count = Math.max(1, Math.floor((s1 - s0) / 0.29));
  for (let i = 0; i < count; i++) {
    // Here and there a gap, as on any shelf in use.
    if (count > 2 && (i + n) % 4 === 3) continue;
    look.fixtures.push({ kind: "crockery", at: f.at(s0 + ((i + 0.5) * (s1 - s0)) / count, 0), facing: f.facing, z, n: n * 2 + i });
  }
}

/** The doors in the walls round a room, shut. Outside doors always are. */
function shutDoors(level: Level, edges: RoomEdge[]): Shut[] {
  const { axes } = deriveLevelGeometry(level);
  return Object.values(level.openings).flatMap((o): Shut[] => {
    const axis = axes.get(o.wallId);
    if (o.kind !== "door" || o.open || !axis || axis.wall.role === "external") return [];
    const at = pointAtParam(axis, o.offset + o.width / 2);
    const beside = edges.some((e) => {
      if (e.horizontal !== (axis.orientation === "horizontal")) return false;
      const [across, along] = e.horizontal ? [at.y, at.x] : [at.x, at.y];
      return Math.abs(across - e.line) < axis.wall.thickness / 2 + 0.02 && along > e.from && along < e.to;
    });
    const way = o.hinge === "end" ? -1 : 1;
    return beside ? [{ openingId: o.id, at, angle: Math.atan2(axis.dir.y * way, axis.dir.x * way) }] : [];
  });
}

const cache = new WeakMap<Level, Map<InteriorStyle | undefined, RoomInterior[]>>();

/** A floor's colour with its wood tone over it, as the scene tints the boards. */
function toned(floor: string, tone: FloorTone | undefined): string {
  if (!tone) return floor;
  const at = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => Math.round((at(floor, i) * at(FLOOR_TONE_SWATCH[tone].tint, i)) / 255).toString(16).padStart(2, "0")).join("")}`;
}

/** Every room of the plan, dressed in its own style or the house's, up to a floor (all of them when absent). */
export function buildInteriors(plan: PlanDocument, upTo?: Id | null, house?: InteriorStyle): RoomInterior[] {
  const last = upTo ? plan.levels.findIndex((l) => l.id === upTo) : -1;
  const above = plan.levels.slice(0, last < 0 ? undefined : last + 1);
  return (plan.basement ? [plan.basement, ...above] : above).flatMap((level) => {
    if (!cache.has(level)) cache.set(level, new Map());
    const known = cache.get(level)!;
    let made = known.get(house);
    if (!made) {
      const styles = itemRoomStyles(level);
      made = Object.keys(level.rooms).flatMap((id) => roomInterior(level, id, styles, house) ?? []);
      known.set(house, made);
    }
    return made;
  });
}

/** The room a point in the house is in, by plan position and height. */
export function roomAround(rooms: readonly RoomInterior[], p: Point2, z: number): RoomInterior | null {
  return rooms.find((r) => z > r.floorZ - 0.1 && z < r.ceilingZ + 0.1 && r.clear.some((poly) => pointInPolygon(poly, p))) ?? null;
}

/** The rooms with what goes along with some pieces of furniture left out, or with nothing but that. */
export function dressingOf(rooms: readonly RoomInterior[], ids: ReadonlySet<Id>, only: boolean): RoomInterior[] {
  const keep = (id: Id | undefined) => (id !== undefined && ids.has(id)) === only;
  return rooms.map((r) => ({
    ...r,
    ...(only ? { walls: [], fittings: [], lights: [], curtains: [] } : {}),
    decor: r.decor.filter((d) => keep(d.of)),
    fixtures: r.fixtures.filter((f) => keep(f.of)),
    rugs: r.rugs.filter((x) => keep(x.of)),
    lamps: r.lamps.filter((l) => keep(l.on?.id)),
    vases: r.vases.filter((v) => keep(v.on?.id)),
  }));
}
