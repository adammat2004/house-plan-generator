import type { Id } from "../plan/types";
import { rectToPolygon, type PolygonWithHoles } from "./polygons";
import type { ContactMap } from "./topology";
import { rectFromPoints, type Rect } from "./vector";
import { isOrthogonal, type WallAxis } from "./walls";
import type { Point2 } from "../plan/types";

/** The solid plan footprint of a wall, including join extensions. */
export interface WallFootprint {
  wallId: Id;
  /** The footprint itself, or the box round it when it's not a rectangle. */
  rect: Rect;
  /** A wall at an angle, or one meeting such a wall at a corner: `polygon` isn't `rect`. */
  angled?: true;
  polygon: PolygonWithHoles;
  /** Extension beyond the start/end vertex to close corner and tee joins. */
  extendStart: number;
  extendEnd: number;
}

/**
 * Wall footprints. Ends joined to a perpendicular wall extend by
 * half the other wall's thickness, so the union forms clean L, T and X joins.
 * Free ends stop at the vertex. Where a corner isn't square the two walls are
 * cut along the line between its inner and outer points, so they meet
 * without a gap; a wall ending against the side of one at an angle stops at
 * its centreline, which is always inside it.
 */
export function wallFootprints(axes: Map<Id, WallAxis>, contacts: ContactMap): Map<Id, WallFootprint> {
  const result = new Map<Id, WallFootprint>();
  for (const axis of axes.values()) {
    if (axis.orientation === "degenerate") continue;
    const ends = [mitreAt(axis, "start", axes, contacts), mitreAt(axis, "end", axes, contacts)] as const;
    if (!isOrthogonal(axis) || ends[0] || ends[1]) {
      result.set(axis.wallId, angledFootprint(axis, ends, contacts, axes));
      continue;
    }
    let extendStart = 0;
    let extendEnd = 0;
    for (const c of contacts.get(axis.wallId) ?? []) {
      if (!c.perpendicular || !isOrthogonal(axes.get(c.otherWallId)!)) continue;
      if (c.thisEnd === "start") extendStart = Math.max(extendStart, c.otherThickness / 2);
      if (c.thisEnd === "end") extendEnd = Math.max(extendEnd, c.otherThickness / 2);
    }
    const half = axis.wall.thickness / 2;
    const p0 = { x: axis.start.x - axis.dir.x * extendStart, y: axis.start.y - axis.dir.y * extendStart };
    const p1 = { x: axis.end.x + axis.dir.x * extendEnd, y: axis.end.y + axis.dir.y * extendEnd };
    const rect: Rect =
      axis.orientation === "horizontal"
        ? { minX: Math.min(p0.x, p1.x), maxX: Math.max(p0.x, p1.x), minY: axis.line - half, maxY: axis.line + half }
        : { minX: axis.line - half, maxX: axis.line + half, minY: Math.min(p0.y, p1.y), maxY: Math.max(p0.y, p1.y) };
    result.set(axis.wallId, { wallId: axis.wallId, rect, polygon: rectToPolygon(rect), extendStart, extendEnd });
  }
  return result;
}

/** The left and right points of a corner that isn't square, seen along this wall; null at any other end. */
function mitreAt(axis: WallAxis, end: "start" | "end", axes: Map<Id, WallAxis>, contacts: ContactMap): { left: Point2; right: Point2 } | null {
  const corners = (contacts.get(axis.wallId) ?? []).filter((c) => c.thisEnd === end && c.otherEnd && axes.get(c.otherWallId)!.wall.role === axis.wall.role);
  if (corners.length !== 1) return null;
  const other = axes.get(corners[0].otherWallId)!;
  if (isOrthogonal(axis) && isOrthogonal(other)) return null;
  const p = end === "start" ? axis.start : axis.end;
  // The other wall's direction as it's walked in the same sense as this one, through the corner.
  const flip = (corners[0].otherEnd === end ? -1 : 1) as 1 | -1;
  const on = { x: other.dir.x * flip, y: other.dir.y * flip };
  const n1 = axis.normal;
  const n2 = { x: -on.y, y: on.x };
  const cross = n1.x * n2.y - n1.y * n2.x;
  const h1 = axis.wall.thickness / 2;
  const h2 = other.wall.thickness / 2;
  if (Math.abs(cross) < 1e-3) return { left: { x: p.x + n1.x * h1, y: p.y + n1.y * h1 }, right: { x: p.x - n1.x * h1, y: p.y - n1.y * h1 } };
  const d = { x: (h1 * n2.y - h2 * n1.y) / cross, y: (h2 * n1.x - h1 * n2.x) / cross };
  return { left: { x: p.x + d.x, y: p.y + d.y }, right: { x: p.x - d.x, y: p.y - d.y } };
}

function angledFootprint(axis: WallAxis, ends: readonly [ReturnType<typeof mitreAt>, ReturnType<typeof mitreAt>], contacts: ContactMap, axes: Map<Id, WallAxis>): WallFootprint {
  const half = axis.wall.thickness / 2;
  const square = (end: "start" | "end") => {
    const sign = end === "start" ? -1 : 1;
    const p = end === "start" ? axis.start : axis.end;
    // Square to the wall it ends on: closed as usual. Otherwise it stops at that wall's centreline.
    const reach = Math.max(0, ...(contacts.get(axis.wallId) ?? []).filter((c) => c.perpendicular && c.thisEnd === end && isOrthogonal(axis) && isOrthogonal(axes.get(c.otherWallId)!)).map((c) => c.otherThickness / 2));
    const q = { x: p.x + axis.dir.x * reach * sign, y: p.y + axis.dir.y * reach * sign };
    return { left: { x: q.x + axis.normal.x * half, y: q.y + axis.normal.y * half }, right: { x: q.x - axis.normal.x * half, y: q.y - axis.normal.y * half } };
  };
  const a = ends[0] ?? square("start");
  const b = ends[1] ?? square("end");
  const outer = [a.right, b.right, b.left, a.left].map((p) => ({ x: tidy(p.x), y: tidy(p.y) }));
  return { wallId: axis.wallId, rect: rectFromPoints(outer), angled: true, polygon: { outer, holes: [] }, extendStart: 0, extendEnd: 0 };
}

/** To a hundredth of a millimetre: walls sharing a corner get exactly the same corner points. */
const tidy = (v: number) => Math.round(v * 1e5) / 1e5;
