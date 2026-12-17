import { deriveLevelGeometry } from "@/domain/geometry/derive";
import { roundToPrecision } from "@/domain/geometry/numeric";
import type { WallAxis } from "@/domain/geometry/walls";
import type { ElementKind, Id, Level, Point2 } from "@/domain/plan/types";

/**
 * Where a porch, chimney or dormer lands when it's dragged in 3D: the
 * outside wall under the pointer (or the nearest one to the point on the
 * roof or ground it's over) and how far along it. Plan metres; no WebGL.
 */

export interface Spot {
  wallId: Id;
  offset: number;
}

/** How near a picked centre has to come to a door's or the wall's middle to snap to it. */
export const SNAP = 0.25;
/** Positions otherwise round to this. */
export const STEP = 0.05;
/** The farthest a point on the roof or ground can be from a wall's face and still choose it. */
const REACH = 4;

/** Outside walls of a floor, by id. */
export function outsideAxes(level: Level): Map<Id, WallAxis> {
  const out = new Map<Id, WallAxis>();
  for (const [id, axis] of deriveLevelGeometry(level).axes) if (axis.wall.role === "external") out.set(id, axis);
  return out;
}

/** How far along a wall a plan point is, measured from its start. */
export const alongWall = (axis: WallAxis, p: Point2) => (p.x - axis.start.x) * axis.dir.x + (p.y - axis.start.y) * axis.dir.y;

/** The outward side of an outside wall (outside walls run counterclockwise, so it's to the right of the axis). */
export const outwardOf = (axis: WallAxis): Point2 => ({ x: -axis.normal.x, y: -axis.normal.y });

/** A point on a wall's outside face, `s` along it. */
export function facePoint(axis: WallAxis, s: number): Point2 {
  const out = outwardOf(axis);
  const half = axis.wall.thickness / 2;
  return { x: axis.start.x + axis.dir.x * s + out.x * half, y: axis.start.y + axis.dir.y * s + out.y * half };
}

/** The wall's direction, radians CCW from +x. */
export const wallAngle = (axis: WallAxis) => Math.atan2(axis.dir.y, axis.dir.x);

/**
 * The outside wall nearest a plan point, within reach of its face, and how
 * far along it the point is. Only walls whose outside the point is on (or
 * near) count, so a point over the roof picks the eave below it.
 */
export function nearestWall(axes: ReadonlyMap<Id, WallAxis>, p: Point2, reach = REACH): { wallId: Id; along: number } | null {
  let best: { wallId: Id; along: number; distance: number } | null = null;
  for (const [wallId, axis] of axes) {
    const s = alongWall(axis, p);
    const clamped = Math.min(Math.max(s, 0), axis.length);
    const face = facePoint(axis, clamped);
    const out = outwardOf(axis);
    // Distance out from the face (negative is inside the house, under the roof).
    const across = (p.x - face.x) * out.x + (p.y - face.y) * out.y;
    const past = s - clamped;
    const distance = Math.hypot(Math.max(Math.abs(across), 0), past);
    if (distance > reach) continue;
    if (!best || distance < best.distance) best = { wallId, along: s, distance };
  }
  return best ? { wallId: best.wallId, along: best.along } : null;
}

/** Centres a dragged element snaps to on a wall: its middle, and for a porch its doors. */
export function snapCentres(level: Level, axis: WallAxis, kind: ElementKind): number[] {
  const centres = [axis.length / 2];
  if (kind === "porch") for (const o of Object.values(level.openings)) if (o.wallId === axis.wallId && o.kind === "door") centres.push(o.offset + o.width / 2);
  return centres;
}

/**
 * Where an element of `width` goes when its middle is wanted at `centre`
 * along a wall: kept on the wall, snapped to a door or the wall's middle
 * when near one, else to the nearest 5 cm. Null when the wall is too short.
 */
export function offsetFor(level: Level, axis: WallAxis, kind: ElementKind, width: number, centre: number): number | null {
  if (axis.length < width - 1e-6) return null;
  const snapped = snapCentres(level, axis, kind).find((c) => Math.abs(c - centre) <= SNAP);
  const raw = snapped !== undefined ? snapped - width / 2 : Math.round((centre - width / 2) / STEP) * STEP;
  return roundToPrecision(Math.min(Math.max(raw, 0), axis.length - width));
}
