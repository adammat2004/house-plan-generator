import { deriveLevelGeometry } from "@/domain/geometry/derive";
import { pointAtParam, type WallAxis } from "@/domain/geometry/walls";
import { elementRect } from "@/domain/exterior/elementRect";
import { rectOverlap } from "@/domain/exterior/grounds";
import type { Rect } from "@/domain/geometry/vector";
import type { Balcony, Chimney, Dormer, Level, Point2, Porch } from "@/domain/plan/types";
import type { Box } from "./houseModel";
import { pointInRing } from "@/domain/geometry/polygons";
import { roofHeight, type RoofPiece } from "./roofModel";

/**
 * Porches, chimneys, dormers and balconies as plain 3D data: boxes and small roof
 * pieces, placed from the wall each one stands against and the roof it
 * meets. World metres, plan x and y, z up. No WebGL here.
 */

export interface ElementGeometry {
  /** Every piece carries its element's `elementId`. */
  boxes: Box[];
  /** Small pitched roofs (gabled porches and dormers), drawn apart from the house roof. */
  roofs: RoofPiece[];
}

export interface ElementContext {
  /** Where this floor stands. */
  z: number;
  /** The house's roof, at world heights; empty when it's flat or off. */
  roofs: readonly RoofPiece[];
  /** Where a flat roof's parapet tops out, when the roof is flat and shown; null when there is no roof. */
  flatTop: number | null;
  /** The top of the highest walls of the whole house: a chimney always clears them. */
  wallsTop: number;
  /** The ground under the balconies above this floor: a porch beneath one has a flat roof. */
  balconies?: readonly Rect[];
}

/** The ground under every balcony of these floors. */
export const balconyRects = (levels: readonly Level[]): Rect[] => levels.flatMap((l) => Object.values(l.elements ?? {}).flatMap((e) => (e.kind === "balcony" ? (elementRect(l, e) ?? []) : [])));

const POST = 0.12;
const PORCH_FLOOR = 0.15;
const PORCH_PITCH = Math.tan((35 * Math.PI) / 180);
const DORMER_PITCH = Math.tan((40 * Math.PI) / 180);
/** A dormer's front stands this far in from the wall's outside face. */
const DORMER_SETBACK = 0.3;
const DORMER_FACE = 1.35;
const CHEEK = 0.1;
const BALCONY_SLAB = 0.18;
const RAIL_TOP = 1.05;
/** The deepest balcony that hangs off the wall alone. */
const BRACKETED = 1.6;
/** A chimney clears any roof within this distance by `CHIMNEY_CLEAR`. */
const CHIMNEY_REACH = 2.3;
const CHIMNEY_CLEAR = 0.6;

/** The height of the house roof over a point, or null where there is none. */
export function roofAt(roofs: readonly RoofPiece[], p: Point2): number | null {
  let best: number | null = null;
  for (const piece of roofs) {
    const r = piece.rect;
    if (p.x < r.minX - 1e-9 || p.x > r.maxX + 1e-9 || p.y < r.minY - 1e-9 || p.y > r.maxY + 1e-9) continue;
    if (piece.ring && !pointInRing(piece.ring, p)) continue;
    const z = roofHeight(piece, p.x, p.y);
    if (best === null || z > best) best = z;
  }
  return best;
}

export function elementGeometry(level: Level, context: ElementContext): ElementGeometry {
  const out: ElementGeometry = { boxes: [], roofs: [] };
  const elements = Object.values(level.elements ?? {});
  if (!elements.length) return out;
  const axes = deriveLevelGeometry(level).axes;
  for (const element of elements) {
    const axis = axes.get(element.wallId);
    if (!axis || axis.wall.role !== "external") continue;
    const frame = wallFrame(axis);
    const [boxes, roofs] = [out.boxes.length, out.roofs.length];
    if (element.kind === "porch") porch(element, frame, context, out);
    else if (element.kind === "chimney") chimney(element, frame, context, out);
    else if (element.kind === "balcony") balcony(element, frame, context, out);
    else dormer(element, frame, context, out);
    // Tagged, so the 3D view can pick and move each one as a whole.
    for (let i = boxes; i < out.boxes.length; i++) out.boxes[i].elementId = element.id;
    for (let i = roofs; i < out.roofs.length; i++) out.roofs[i].elementId = element.id;
  }
  return out;
}

/** A wall's own frame: `at(s, d)` is `s` along the wall and `d` out from its outside face (negative is in). */
interface WallFrame {
  axis: WallAxis;
  out: Point2;
  angle: number;
  at(s: number, d: number): Point2;
}

function wallFrame(axis: WallAxis): WallFrame {
  // Outside walls run counterclockwise, so the outside is to the right of the axis.
  const out = { x: -axis.normal.x, y: -axis.normal.y };
  const half = axis.wall.thickness / 2;
  return {
    axis,
    out,
    angle: Math.atan2(axis.dir.y, axis.dir.x),
    at(s, d) {
      const p = pointAtParam(axis, s);
      return { x: p.x + out.x * (half + d), y: p.y + out.y * (half + d) };
    },
  };
}

type Kind = Box["kind"];

/** A box in the wall's frame: `s0`–`s1` along it, `d0`–`d1` out from its face, `z0`–`z1` up. */
function box(f: WallFrame, kind: Kind, s0: number, s1: number, d0: number, d1: number, z0: number, z1: number, extra: Partial<Box> = {}): Box {
  return { kind, center: f.at((s0 + s1) / 2, (d0 + d1) / 2), length: s1 - s0, depth: d1 - d0, z0, height: z1 - z0, angle: f.angle, ...extra };
}

/** The axis-aligned plan rectangle of a span in the wall's frame. */
function rectOf(f: WallFrame, s0: number, s1: number, d0: number, d1: number) {
  const [a, b] = [f.at(s0, d0), f.at(s1, d1)];
  return { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) };
}

/** Eaves on the two sides that run out from the wall: the ridge runs out from it and the gable faces out. */
function sideEaves(f: WallFrame) {
  const horizontal = f.axis.orientation === "horizontal";
  return { minX: horizontal, maxX: horizontal, minY: !horizontal, maxY: !horizontal };
}

function porch(p: Porch, f: WallFrame, c: ElementContext, out: ElementGeometry) {
  const wallTop = c.z + f.axis.wall.height;
  const s0 = p.offset;
  const s1 = p.offset + p.width;
  const top = c.z + Math.min(2.5, Math.max(2.2, f.axis.wall.height - 0.1));
  out.boxes.push(box(f, "deck", s0, s1, 0, p.depth, c.z, c.z + PORCH_FLOOR));
  for (const s of [s0 + 0.08, s1 - 0.08 - POST]) out.boxes.push(box(f, "trim", s, s + POST, p.depth - 0.08 - POST, p.depth - 0.08, c.z + PORCH_FLOOR, top - 0.2));
  out.boxes.push(box(f, "trim", s0, s1, p.depth - 0.2, p.depth, top - 0.2, top));
  const under = rectOf(f, s0, s1, 0, p.depth);
  if (p.roof === "gabled" && !c.balconies?.some((r) => rectOverlap(r, under) > 1e-3)) {
    // A ridge running out from the wall, kept under the floor above's windows.
    const half = p.width / 2 + 0.1;
    const cap = wallTop + 0.9;
    const slope = Math.min(PORCH_PITCH, (cap - top - 0.12) / half);
    if (slope > 0.2) {
      out.roofs.push({ rect: rectOf(f, s0 - 0.1, s1 + 0.1, 0, p.depth + 0.15), z0: top, skirt: 0.12, slope, eaves: sideEaves(f), gable: true });
      return;
    }
  }
  out.boxes.push(box(f, "roof", s0 - 0.1, s1 + 0.1, 0, p.depth + 0.1, top, top + 0.15));
}

/** A slab level with the floor inside, a balustrade on its three open sides, and brackets or posts to hold it up. */
function balcony(b: Balcony, f: WallFrame, c: ElementContext, out: ElementGeometry) {
  const [s0, s1, d] = [b.offset, b.offset + b.width, b.depth];
  const under = c.z - BALCONY_SLAB;
  const kind = b.balustrade ?? "metal";
  const put = (k: Kind, a0: number, a1: number, d0: number, d1: number, z0: number, z1: number) => out.boxes.push(box(f, k, a0, a1, d0, d1, z0, z1));
  put(kind === "timber" ? "timber" : "deck", s0, s1, 0, d, under, c.z);
  if (kind === "timber") put("trim", s0 - 0.01, s1 + 0.01, d, d + 0.03, under - 0.02, c.z + 0.01);

  const top = c.z + RAIL_TOP;
  const IN = 0.04;
  /** The three open sides: along one from its start, in the frame's own directions. */
  const runs: Array<{ length: number; corners?: true; at: (from: number, to: number, half: number) => [number, number, number, number] }> = [
    { length: d - IN, at: (p, q, h) => [s0 + IN - h, s0 + IN + h, p, q] },
    { length: d - IN, at: (p, q, h) => [s1 - IN - h, s1 - IN + h, p, q] },
    // The posts at its corners are the other two's.
    { length: s1 - s0 - 2 * IN, corners: true, at: (p, q, h) => [s0 + IN + p, s0 + IN + q, d - IN - h, d - IN + h] },
  ];
  const wood = kind === "timber" ? "timber" : "balustrade";
  for (const { length, corners, at } of runs) {
    const piece = (k: Kind, from: number, to: number, half: number, z0: number, z1: number) => put(k, ...at(from, to, half), z0, z1);
    const thick = kind === "timber" ? 0.045 : 0.025;
    // The top rail a hair wider than the posts, so where they meet nothing flickers.
    piece(wood, -thick, length + thick, thick + 0.004, top - 0.05, top);
    const posts = Math.max(1, Math.ceil(length / (kind === "timber" ? 1.6 : 1.4)));
    for (let i = corners ? 1 : 0; i <= (corners ? posts - 1 : posts); i++) piece(wood, (length * i) / posts - thick, (length * i) / posts + thick, thick, c.z, top - 0.05);
    for (let i = 0; i < posts; i++) {
      const [from, to] = [(length * i) / posts + thick, (length * (i + 1)) / posts - thick];
      if (kind === "glass") piece("pane", from + 0.02, to - 0.02, 0.006, c.z + 0.08, top - 0.08);
      else if (kind === "timber") for (let z = c.z + 0.1; z + 0.12 < top - 0.08; z += 0.16) piece("timber", from, to, 0.012, z, z + 0.12);
      else {
        piece(wood, from, to, 0.012, c.z + 0.08, c.z + 0.105);
        const gaps = Math.max(1, Math.round((to - from) / 0.12));
        for (let k = 1; k < gaps; k++) piece(wood, from + ((to - from) * k) / gaps - 0.007, from + ((to - from) * k) / gaps + 0.007, 0.007, c.z + 0.105, top - 0.05);
      }
    }
  }

  // A shallow one hangs off the wall on brackets; a deep one stands on posts.
  const hold = kind === "timber" ? "timber" : "trim";
  if (d <= BRACKETED) {
    const count = Math.max(2, Math.round(b.width / 1.6) + 1);
    for (let i = 0; i < count; i++) {
      const s = s0 + 0.12 + ((b.width - 0.24) * i) / (count - 1);
      put(hold, s - 0.035, s + 0.035, 0, d * 0.75, under - 0.09, under);
      put(hold, s - 0.035, s + 0.035, 0, 0.07, under - 0.45, under - 0.09);
    }
  } else for (const s of [s0 + 0.06, s1 - 0.06 - POST]) put(hold, s, s + POST, d - 0.06 - POST, d - 0.06, 0, under);
}

function chimney(ch: Chimney, f: WallFrame, c: ElementContext, out: ElementGeometry) {
  const s0 = ch.offset;
  const s1 = ch.offset + ch.width;
  // Clear every bit of roof near the stack.
  let roof = Math.max(c.flatTop ?? 0, c.wallsTop);
  for (let d = -CHIMNEY_REACH; d <= ch.depth; d += 0.25) {
    for (const s of [s0, (s0 + s1) / 2, s1]) {
      const z = roofAt(c.roofs, f.at(s, d));
      if (z !== null) roof = Math.max(roof, z);
    }
  }
  const top = roof + CHIMNEY_CLEAR;
  const finish = { exterior: ch.finish ?? "brick" } as const;
  out.boxes.push(box(f, "cladding", s0, s1, 0, ch.depth, c.z, top, { finish }));
  // A stone cap standing out a little, and a pot or two on it.
  out.boxes.push(box(f, "cladding", s0 - 0.05, s1 + 0.05, -0.05, ch.depth + 0.05, top, top + 0.1, { finish: { exterior: "stone" } }));
  const pots = ch.width >= 0.8 ? 2 : 1;
  for (let k = 0; k < pots; k++) {
    const s = s0 + (ch.width * (k + 0.5)) / pots;
    out.boxes.push(box(f, "pot", s - 0.1, s + 0.1, ch.depth / 2 - 0.1, ch.depth / 2 + 0.1, top + 0.1, top + 0.45));
  }
}

/** The roof where a dormer's front stands, or null where it has nothing to stand on: only an eave will do, so the roof must rise going in. */
function dormerBase(dm: { offset: number; width: number }, f: WallFrame, c: Pick<ElementContext, "z" | "roofs">): number | null {
  const mid = dm.offset + dm.width / 2;
  const base = roofAt(c.roofs, f.at(mid, -DORMER_SETBACK));
  const further = roofAt(c.roofs, f.at(mid, -DORMER_SETBACK - 0.5));
  if (base === null || further === null || further - base < 0.1 || base > c.z + f.axis.wall.height + 1.2) return null;
  return base;
}

/** Whether a dormer here would be drawn: false on a gable end, under a flat roof, or where a wall above covers the eave. */
export function dormerStands(level: Level, roofs: readonly RoofPiece[], at: { wallId: string; offset: number; width: number }): boolean {
  const axis = deriveLevelGeometry(level).axes.get(at.wallId);
  return !!axis && axis.wall.role === "external" && dormerBase(at, wallFrame(axis), { z: level.elevation, roofs }) !== null;
}

function dormer(dm: Dormer, f: WallFrame, c: ElementContext, out: ElementGeometry) {
  const s0 = dm.offset;
  const s1 = dm.offset + dm.width;
  const mid = (s0 + s1) / 2;
  const front = -DORMER_SETBACK;
  const base = dormerBase(dm, f, c);
  if (base === null) return;
  const top = base + DORMER_FACE;
  // The cheeks run back until the roof is above the dormer's top.
  let back = front - 0.2;
  while (back > front - 6) {
    const z = Math.min(...[s0, mid, s1].map((s) => roofAt(c.roofs, f.at(s, back)) ?? -Infinity));
    if (z >= top + 0.15) break;
    back -= 0.1;
  }
  const bury = base - 0.3;
  // Front: a window in a panel of the house's facing, cheeks either side.
  const w0 = s0 + 0.15;
  const w1 = s1 - 0.15;
  const sill = base + 0.25;
  const head = top - 0.15;
  out.boxes.push(
    box(f, "cladding", s0, s1, front - CHEEK, front, bury, sill),
    box(f, "cladding", s0, w0, front - CHEEK, front, sill, head),
    box(f, "cladding", w1, s1, front - CHEEK, front, sill, head),
    box(f, "cladding", s0, s1, front - CHEEK, front, head, top),
    box(f, "glass", w0 + 0.05, w1 - 0.05, front - 0.06, front - 0.04, sill + 0.05, head - 0.05),
    box(f, "frame", w0, w1, front - 0.08, front - 0.02, sill, sill + 0.05),
    box(f, "frame", w0, w1, front - 0.08, front - 0.02, head - 0.05, head),
    box(f, "frame", w0, w0 + 0.05, front - 0.08, front - 0.02, sill, head),
    box(f, "frame", w1 - 0.05, w1, front - 0.08, front - 0.02, sill, head),
    box(f, "cladding", s0, s0 + CHEEK, back, front - CHEEK, bury, top),
    box(f, "cladding", s1 - CHEEK, s1, back, front - CHEEK, bury, top),
  );
  if (dm.roof === "gabled") {
    out.roofs.push({ rect: rectOf(f, s0 - 0.1, s1 + 0.1, back, front + 0.15), z0: top, skirt: 0.1, slope: DORMER_PITCH, eaves: sideEaves(f), gable: true });
  } else {
    out.boxes.push(box(f, "roof", s0 - 0.1, s1 + 0.1, back, front + 0.15, top, top + 0.12));
  }
}
